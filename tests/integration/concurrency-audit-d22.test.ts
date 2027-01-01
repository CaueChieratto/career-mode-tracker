import { FirebaseError } from 'firebase/app';
import { expect, it } from 'vitest';
import { ServiceMatches } from '../../src/common/services/ServiceMatches';
import { reconcileMatch } from '../../src/common/services/ServiceTable/reconcileMatch';
import type { TableTeamData } from '../../src/common/interfaces/TableTeamData';
import { career, match, season, stat } from '../../src/test/factories/domain';
import { boundary } from './firestoreBoundary';
import {
  deferred,
  failOnce,
  list,
  matchPath,
  put,
  read,
  seasonPath,
  seedCareer,
} from './helpers';

const league = { name: 'Liga', trophy: '', logo: '', league: true };

async function seedTwoMatches(initialUpdatedAt = 1000) {
  const m1 = match({ matchesId: 'm1', homeTeam: 'Clube', awayTeam: 'Rival A' });
  const m2 = match({ matchesId: 'm2', homeTeam: 'Clube', awayTeam: 'Rival B' });
  const c = career({
    updatedAt: initialUpdatedAt,
    clubData: [season({ leagues: [league], matches: [m1, m2], table: [] })],
  });
  await seedCareer(c);
  await put(matchPath('m1'), m1);
  await put(matchPath('m2'), m2);
  return { c, m1, m2 };
}

it('D22-C1: duas partidas diferentes atualizadas simultaneamente convergem sem perda na tabela', async () => {
  await seedTwoMatches();
  const gate = deferred();
  let getDocsHits = 0;
  boundary.hook = async (call) => {
    if (
      call.operation === 'getDocs' &&
      call.path.endsWith('/table') &&
      call.phase === 'after'
    ) {
      if (++getDocsHits === 2) gate.resolve();
      await gate.promise;
    }
  };

  await Promise.all([
    reconcileMatch(
      'c1',
      's1',
      'm1',
      match({
        matchesId: 'm1',
        homeTeam: 'Clube',
        awayTeam: 'Rival A',
        status: 'FINISHED',
        homeScore: 2,
        awayScore: 0,
        result: 'V',
      }),
    ),
    reconcileMatch(
      'c1',
      's1',
      'm2',
      match({
        matchesId: 'm2',
        homeTeam: 'Clube',
        awayTeam: 'Rival B',
        status: 'FINISHED',
        homeScore: 1,
        awayScore: 1,
        result: 'E',
      }),
    ),
  ]);

  const rows = await list<TableTeamData>(`${seasonPath()}/table`);
  expect(rows).toHaveLength(3);
  expect(rows.find((r) => r.name === 'Clube')).toMatchObject({
    played: 2,
    won: 1,
    drawn: 1,
    lost: 0,
    points: 4,
    goalsFor: 3,
    goalsAgainst: 1,
  });
  expect(rows.find((r) => r.name === 'Rival A')).toMatchObject({
    played: 1,
    points: 0,
  });
  expect(rows.find((r) => r.name === 'Rival B')).toMatchObject({
    played: 1,
    points: 1,
  });
});

it('D22-C2: duas atualizações concorrentes na mesma partida convergem sem duplicar pontuação', async () => {
  await seedTwoMatches();
  const gate = deferred();
  let reads = 0;
  boundary.hook = async (call) => {
    if (
      call.operation === 'getDoc' &&
      call.path === matchPath('m1') &&
      call.phase === 'after'
    ) {
      if (++reads === 2) gate.resolve();
      await gate.promise;
    }
  };

  await Promise.all([
    reconcileMatch(
      'c1',
      's1',
      'm1',
      match({
        matchesId: 'm1',
        homeTeam: 'Clube',
        awayTeam: 'Rival A',
        status: 'FINISHED',
        homeScore: 3,
        awayScore: 1,
        result: 'V',
      }),
    ),
    reconcileMatch(
      'c1',
      's1',
      'm1',
      match({
        matchesId: 'm1',
        homeTeam: 'Clube',
        awayTeam: 'Rival A',
        status: 'FINISHED',
        homeScore: 0,
        awayScore: 2,
        result: 'D',
      }),
    ),
  ]);

  const savedMatch = await read(matchPath('m1'));
  const rows = await list<TableTeamData>(`${seasonPath()}/table`);
  expect(rows).toHaveLength(2);
  const clubRow = rows.find((r) => r.name === 'Clube')!;
  expect(clubRow.played).toBe(1);
  expect(clubRow.goalsFor).toBe(savedMatch?.homeScore);
  expect(clubRow.goalsAgainst).toBe(savedMatch?.awayScore);
});

it('D22-C3: atualizações simultâneas de estatísticas (p1 e p2) convergem com maxAttempts: 5 sem sobrescrita mútua', async () => {
  await seedTwoMatches();
  const gate = deferred();
  let parentReads = 0;
  boundary.hook = async (call) => {
    if (
      call.operation === 'getDoc' &&
      call.path === matchPath('m1') &&
      call.phase === 'after'
    ) {
      if (++parentReads === 2) gate.resolve();
      await gate.promise;
    }
  };

  await Promise.all([
    ServiceMatches.savePlayerStatsToSubcollection('c1', 's1', 'm1', [
      stat({ playerId: 'p1', goals: 2, rating: 9 }),
    ]),
    ServiceMatches.savePlayerStatsToSubcollection('c1', 's1', 'm1', [
      stat({ playerId: 'p2', goals: 1, assists: 1, rating: 8 }),
    ]),
  ]);

  const subStats = await list(`${matchPath('m1')}/playerStats`);
  expect(subStats.map((s) => s._documentId).sort()).toEqual(['p1', 'p2']);
  const parent = await read(matchPath('m1'));
  expect((parent?.playerStats as Array<{ playerId: string }>).map((s) => s.playerId).sort()).toEqual([
    'p1',
    'p2',
  ]);
});

it('D22-C4: falha transitória seguida de sucesso recupera atomicamente sem duplicação', async () => {
  await seedTwoMatches();
  let injected = false;
  boundary.hook = (call) => {
    if (
      !injected &&
      call.operation === 'updateDoc' &&
      call.path === matchPath('m1') &&
      call.phase === 'before'
    ) {
      injected = true;
      throw new FirebaseError('aborted', 'Injected transient transaction conflict');
    }
  };

  const result = await ServiceMatches.savePlayerStatsToSubcollection('c1', 's1', 'm1', [
    stat({ playerId: 'p1', goals: 3 }),
  ]);

  expect(injected).toBe(true);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ playerId: 'p1', goals: 3 });
  expect(await list(`${matchPath('m1')}/playerStats`)).toHaveLength(1);
});

it('D22-C5: falha permanente (permission-denied) aborta em tentativa única sem retry indevido', async () => {
  await seedTwoMatches();
  boundary.calls = [];
  failOnce('setDoc', '/matches/m1', 'before', 'permission-denied');

  await expect(
    reconcileMatch(
      'c1',
      's1',
      'm1',
      match({
        matchesId: 'm1',
        homeTeam: 'Clube',
        awayTeam: 'Rival A',
        status: 'FINISHED',
        homeScore: 2,
        awayScore: 0,
        result: 'V',
      }),
    ),
  ).rejects.toThrow('Injected');

  const setCalls = boundary.calls.filter(
    (c) => c.operation === 'setDoc' && c.path === matchPath('m1') && c.phase === 'before',
  );
  expect(setCalls).toHaveLength(1);
  expect(await read(matchPath('m1'))).toMatchObject({ status: 'SCHEDULED' });
  expect(await list(`${seasonPath()}/table`)).toEqual([]);
});

it('D22-C6: esgotamento contínuo de tentativas transitórias (aborted) propaga erro e preserva estado anterior', async () => {
  await seedTwoMatches();
  let blockedWrites = 0;
  boundary.hook = (call) => {
    if (
      call.operation === 'updateDoc' &&
      call.path === matchPath('m1') &&
      call.phase === 'before'
    ) {
      blockedWrites += 1;
      throw new FirebaseError('aborted', 'Persistent contention exhaustion');
    }
  };

  await expect(
    ServiceMatches.savePlayerStatsToSubcollection('c1', 's1', 'm1', [
      stat({ playerId: 'p1', goals: 4 }),
    ]),
  ).rejects.toThrow('Persistent contention exhaustion');

  expect(blockedWrites).toBe(5);
  expect(await list(`${matchPath('m1')}/playerStats`)).toEqual([]);
  expect((await read(matchPath('m1')))?.playerStats).toBeUndefined();
});

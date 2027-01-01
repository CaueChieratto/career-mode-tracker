import { assertSafeEnvironment, assertSafePath, loadGuard } from './protected-user-guard.cjs';

const root = 'http://127.0.0.1:8089/v1/projects/demo-career-tracker-integration/databases/(default)/documents/';
const fixtureUids = ['emulator-fixture-a', 'emulator-fixture-b'];

function encodeFirestorePath(rawPath: string): string {
  const queryIndex = rawPath.indexOf('?');
  const resourcePart = queryIndex >= 0 ? rawPath.slice(0, queryIndex) : rawPath;
  const queryPart = queryIndex >= 0 ? rawPath.slice(queryIndex) : '';
  const lastSlashIndex = resourcePart.lastIndexOf('/');
  const methodColonIndex = resourcePart.indexOf(':', lastSlashIndex + 1);
  const pathOnly = methodColonIndex >= 0 ? resourcePart.slice(0, methodColonIndex) : resourcePart;
  const methodSuffix = methodColonIndex >= 0 ? resourcePart.slice(methodColonIndex) : '';
  const encodedPath = pathOnly
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${encodedPath}${methodSuffix}${queryPart}`;
}

async function request(path: string, method: string, body?: object) {
  assertSafeEnvironment();
  assertSafePath(path);
  if (!fixtureUids.some(uid => path === `users/${uid}` || path.startsWith(`users/${uid}/`) || path.startsWith(`users/${uid}:`))) throw new Error('UNSCOPED_TEST_DELETE_BLOCKED');
  const response = await fetch(root + encodeFirestorePath(path), {
    method, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error('FIXTURE_RESET_FAILED');
  return response.json();
}

async function clearDocument(path: string): Promise<void> {
  let pageToken: string | undefined;
  do {
    const page = await request(path + ':listCollectionIds', 'POST', { pageSize: 100, ...(pageToken ? { pageToken } : {}) });
    for (const collectionId of page.collectionIds || []) {
      let next: string | undefined;
      do {
        const children = await request(`${path}/${collectionId}?showMissing=true&pageSize=100${next ? '&pageToken=' + encodeURIComponent(next) : ''}`, 'GET');
        for (const child of children.documents || []) {
          const childPath = child.name.split('/documents/')[1];
          if (!childPath?.startsWith(path + '/')) throw new Error('UNSCOPED_TEST_DELETE_BLOCKED');
          await clearDocument(childPath);
        }
        next = children.nextPageToken;
      } while (next);
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  await request(path, 'DELETE');
}

export async function resetFixtureUsers() {
  assertSafeEnvironment();
  for (const uid of fixtureUids) {
    loadGuard().assertUid(uid);
    await clearDocument(`users/${uid}`);
  }
}

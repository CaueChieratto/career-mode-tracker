import { Career } from "../../../../../common/interfaces/Career";
import { ServiceCareer } from "../../../../../common/services/ServiceCareer";
import { ColorsService } from "../../../../../common/services/ColorsService";

export async function SaveEditClub(
  career: Career,
  primaryColor: string,
  secondaryColor: string,
  imageUrl?: string,
  clubName?: string,
  managerName?: string,
  createdAt?: Date,
  nation?: string,
) {
  const colorsTeams = [primaryColor, secondaryColor];

  if (nation !== undefined) {
    await ServiceCareer.editCareer(
      career.id,
      colorsTeams,
      imageUrl,
      clubName,
      managerName,
      createdAt,
      nation,
    );
  } else {
    await ServiceCareer.editCareer(
      career.id,
      colorsTeams,
      imageUrl,
      clubName,
      managerName,
      createdAt,
    );
  }

  if (career.groupId && managerName && managerName !== career.managerName) {
    await ServiceCareer.updateCareerGroupManager(career.groupId, managerName);
  }

  if (primaryColor) {
    ColorsService.saveColors(career.id, primaryColor);
  }

  const updatedCareer = {
    ...career,
    colorsTeams,
    teamBadge: imageUrl ?? career.teamBadge,
    clubName: clubName ?? career.clubName,
    nation: nation ?? career.nation,
    managerName: managerName ?? career.managerName,
    createdAt: createdAt ?? career.createdAt,
  };

  return updatedCareer;
}

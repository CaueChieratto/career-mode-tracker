export const auth = {
  currentUser: {
    uid: "test-user",
    getIdToken: async () => "test-id-token",
  } as {
    uid: string;
    getIdToken?: () => Promise<string>;
  } | null,
};
export const db = { projectId: "demo-career-tracker" };
export const functions = {};
export const shouldConnectEmulator = () => false;
export const getFirebaseAppCheckToken = async (): Promise<string | null> => null;

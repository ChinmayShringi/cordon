// Where the token lives. While `token` is null, the page runs on the local stand-in.
export type Deployment = { token: string | null; payee: { name: string; address: string } };

export const DEPLOYMENT: Deployment = {
  token: null,
  payee: { name: "Demo payee", address: "0x000000000000000000000000000000000000c401" },
};

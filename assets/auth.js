import { createAuthClient } from "https://cdn.jsdelivr.net/npm/@neon/auth/+esm";
const AUTH_URL = "https://ep-still-sky-bakutesz.neonauth.c-8.eu-central-1.aws.neon.tech/ethancloud/auth";
const auth = createAuthClient(AUTH_URL, { fetchOptions: { credentials: "include" } });
async function token(){
  if(typeof auth.getJWTToken==="function") return await auth.getJWTToken();
  const session=await auth.getSession();
  return session?.data?.token || session?.data?.session?.token || session?.token || null;
}
window.EthanAuth={
  auth,
  getToken:token,
  async signIn(email,password){return await auth.signIn.email({email,password});},
  async signUp(name,email,password){return await auth.signUp.email({name,email,password});},
  async signOut(){return await auth.signOut();},
  async session(){return await auth.getSession();}
};
window.dispatchEvent(new Event("ethan-auth-ready"));

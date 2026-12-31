export const gmail = /^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/;

export function invitationEmail(email: string) {
  return email.endsWith("@gmail.com") ? gmail.test(email) :
    /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(email);
}

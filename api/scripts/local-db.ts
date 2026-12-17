/**
 * The demo seeders create accounts with a password printed on the terminal,
 * and `demo:emails` points a real mailbox at one of them. Either is fine on a
 * throwaway database and is a handed-out account anywhere else.
 *
 * The check is on the host rather than on NODE_ENV, because the thing that
 * makes this dangerous is where the rows land, not what the process calls
 * itself.
 */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', 'postgres'];

export function refuseIfNotLocal(url: string, why: string): void {
  const host = new URL(url).hostname;
  if (LOCAL_HOSTS.includes(host)) return;
  throw new Error(
    `${why} It refuses to run against ${host}. ` +
      `Point DATABASE_URL at a local database.`,
  );
}

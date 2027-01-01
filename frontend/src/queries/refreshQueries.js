/**
 * Fetch the queries under a key again after their data changed. A request already in flight may predate the change, so
 * it is cancelled rather than reused; several calls in the same task still end in one request.
 * @param {import('@tanstack/react-query').QueryClient} client
 * @param {readonly unknown[]} queryKey
 */
export function refreshQueries(client, queryKey) {
  const filters = { queryKey };
  // invalidateQueries alone would join a first load that is still in flight, hence the explicit cancel
  client.cancelQueries(filters).then(() => client.invalidateQueries(filters, { cancelRefetch: false }));
}

// The answer for a record list, cut to one page if the request asked for that.

// `load(filters)` returns every matching record, already sorted. Without `limit` or `offset` the
// answer is just { [name]: records }. With either one it also says which part this is and how many
// records matched in total.
export async function listPage(name, query, load) {
  const { limit, offset, ...filters } = query;
  const all = await load(filters);
  if (limit === undefined && offset === undefined) return { [name]: all };

  const start = offset ?? 0;
  return {
    [name]: all.slice(start, limit === undefined ? undefined : start + limit),
    pagination: { limit: limit ?? null, offset: start, total: all.length },
  };
}

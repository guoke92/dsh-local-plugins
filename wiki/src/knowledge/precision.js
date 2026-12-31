// A missing BSON path is a count, never a failed request.
export const exactOk = (x) =>
  !!x &&
  x.missing !== true &&
  !x.status &&
  !x.truncated &&
  Number.isSafeInteger(x.nonNull) &&
  Number.isSafeInteger(x.rows)
export const exactColumn = (p, path) => p?.data.exact?.find((x) => x.field === path && exactOk(x))

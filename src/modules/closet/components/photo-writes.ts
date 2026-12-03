/**
 * A garment photo's two writes, as F and garment detail take them: the
 * server functions the route hands in. One copy, so the two screens send
 * the same thing (a removal held to the photo shown, #1407), and a file
 * of its own, so neither screen imports the other's component.
 */
export type UploadGarmentPhoto = (input: {
  data: FormData;
}) => Promise<{ ok: true } | { ok: false; error: string }>;

export type RemoveGarmentPhoto = (input: {
  data: { itemId: string; photoKey: string };
}) => Promise<unknown>;

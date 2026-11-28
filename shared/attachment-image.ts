import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const openAttachmentImage = defineRpc({
  name: "attachment.open-image",
  input: z.object({ dataUrl: z.string().max(28_000_000) }),
  output: z.object({ opened: z.literal(true) }),
});

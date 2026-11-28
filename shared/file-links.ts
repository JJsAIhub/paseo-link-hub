import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const fileLinkActionSchema = z.enum([
  "resolve",
  "reveal",
  "open",
  "app",
  "copy-file",
  "share",
  "airdrop",
]);
export type FileLinkAction = z.infer<typeof fileLinkActionSchema>;
export const fileLinkFailureSchema = z.enum([
  "invalid",
  "not-found",
  "failed",
  "unknown-app",
  "not-installed",
]);
export const hostInfoRpc = defineRpc({
  name: "link-hub.host",
  input: z.object({}),
  output: z.object({ platform: z.string() }),
});

export const fileLinkRpc = defineRpc({
  name: "link-hub.file",
  // Already resolved with the source pane's native workspace base. No href decoding on the server.
  input: z.object({
    path: z.string().min(1).max(16_384),
    action: fileLinkActionSchema,
    appId: z.string().min(1).max(64).optional(),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), path: z.string(), isDirectory: z.boolean() }),
    z.object({
      ok: z.literal(false),
      reason: fileLinkFailureSchema,
      path: z.string().optional(),
      message: z.string().optional(),
    }),
  ]),
});

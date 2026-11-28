import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const openHtmlBrowser = defineRpc({
  name: "link-hub.html.open-browser",
  input: z.object({ path: z.string().min(1) }),
  output: z.object({ opened: z.literal(true) }),
});

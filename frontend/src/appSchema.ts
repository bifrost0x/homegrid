import { z } from "zod";
import { multibyteHint, utf8Length } from "./lib";

export const appSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter an application name.")
    .max(100)
    .refine(
      (value) => utf8Length(value) <= 100,
      "Use an application name of at most 100 UTF-8 bytes.",
    ),
  url: z
    .url("Enter a complete http:// or https:// URL.")
    .refine((v) => /^https?:\/\//i.test(v), "Use an HTTP or HTTPS URL.")
    .refine((v) => {
      try {
        const url = new URL(v);
        return !url.username && !url.password;
      } catch {
        return false;
      }
    }, "Remove the user name and password from the address."),
  description: z
    .string()
    .refine(
      (value) => utf8Length(value) <= 500,
      "This description is too long. Use at most 500 bytes; " + multibyteHint,
    )
    .default(""),
});

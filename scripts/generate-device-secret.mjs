import { randomBytes } from "node:crypto";

// Prints once to the local terminal. Never redirect or commit the output.
process.stdout.write(`${randomBytes(32).toString("hex")}\n`);

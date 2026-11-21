import bcrypt from "bcrypt";
import { opaqueToken } from "../auth/crypto.js";

const password = opaqueToken();
const passwordHash = await bcrypt.hash(password, 10);

process.stdout.write(`${JSON.stringify({ password, passwordHash }, null, 2)}\n`);

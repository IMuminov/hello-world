/**
 * Mark an existing user as a Deep Cluster operator (internal staff), or remove the flag.
 *   npx tsx scripts/make-operator.ts you@example.com
 *   npx tsx scripts/make-operator.ts you@example.com --remove
 * Operators can only open a customer's account while that customer has granted access (Settings → Deep Cluster access).
 */
import "dotenv/config";
import postgres from "postgres";

const [email, flag] = process.argv.slice(2);
if (!email) { console.error("Usage: npx tsx scripts/make-operator.ts <email> [--remove]"); process.exit(1); }
const sql = postgres(process.env.DATABASE_URL_OWNER!, { max: 1 });
const r = await sql`update "user" set is_operator = ${flag !== "--remove"} where email = ${email.toLowerCase()} returning email, is_operator`;
console.log(r.length ? r[0] : `No user with email ${email}`);
await sql.end();

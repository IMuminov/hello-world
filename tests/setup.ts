import { testUrl } from "./global-setup";

// Point both database clients at the test database before any module creates a connection.
process.env.DATABASE_URL_OWNER = testUrl("owner");
process.env.DATABASE_URL = testUrl("app");
// A fixed test key for integration credentials (never used outside tests).
process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
process.env.INBOUND_EMAIL_SECRET = "test-inbound-secret";

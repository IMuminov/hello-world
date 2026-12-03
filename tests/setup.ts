import { testUrl } from "./global-setup";

// Point both database clients at the test database before any module creates a connection.
process.env.DATABASE_URL_OWNER = testUrl("owner");
process.env.DATABASE_URL = testUrl("app");

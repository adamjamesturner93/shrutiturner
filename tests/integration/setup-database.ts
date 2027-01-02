import { resetTestDatabase } from "../../scripts/test-db.mjs";

export default function setup() {
  return resetTestDatabase({ separate: true });
}

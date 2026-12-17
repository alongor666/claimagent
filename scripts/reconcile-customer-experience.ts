import { syntheticExperience } from "./fixtures/customer-experience-synthetic";
import { reconcileCustomerExperience } from "../src/learning/customer-experience";
import { renderCustomerExperience } from "./render-customer-experience";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--html")) {
  console.error("用法：node --import tsx scripts/reconcile-customer-experience.ts [--html]");
  process.exitCode = 2;
} else {
  const report = reconcileCustomerExperience(syntheticExperience);
  console.log(args[0] === "--html" ? renderCustomerExperience(report) : JSON.stringify(report, null, 2));
}

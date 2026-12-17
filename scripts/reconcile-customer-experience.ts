import { syntheticExperience } from "./fixtures/customer-experience-synthetic";
import { reconcileCustomerExperience } from "../src/learning/customer-experience";

console.log(JSON.stringify(reconcileCustomerExperience(syntheticExperience), null, 2));

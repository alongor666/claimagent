import { reconcileCustomerExperience } from "../src/learning/customer-experience";
import { reviewPromiseImprovement } from "../src/learning/manager-improvement";
import { syntheticExperience } from "./fixtures/customer-experience-synthetic";
import { improvementScope } from "./fixtures/manager-improvement-synthetic";

const baseline = reconcileCustomerExperience(syntheticExperience);
const batch = "合成体验十案复验";
const review = reconcileCustomerExperience({
  ...syntheticExperience, batch,
  cases: syntheticExperience.cases.map(row => ({ ...row, batch,
    promises: row.id === "SYN-02" ? row.promises.map(promise => ({ ...promise, sentAt: 69_000 })) : row.promises,
  })),
  observations: syntheticExperience.observations.map(event => ({ ...event, batch })),
  receipts: syntheticExperience.receipts.map(receipt => ({ ...receipt, batch,
    at: receipt.id === "合成发送-02" ? 69_000 : receipt.at,
  })),
});
const result = reviewPromiseImprovement({ report: baseline, scope: improvementScope }, { report: review, scope: improvementScope }, {
  responsibleRole: "专属理赔顾问",
  action: "在反馈截止前核实查勘进度并在群内发送跟进结果",
  targetBasisPoints: 2500,
});
console.log(JSON.stringify(result, null, 2));
if (result.outcome !== "达标") process.exitCode = 1;

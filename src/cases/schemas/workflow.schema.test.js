import { describe, expect, it } from "vitest";
import { workflowData1 } from "../../../test/fixtures/workflow.js";
import { workflowSchema } from "./workflow.schema.js";

const { WorkflowData } = workflowSchema;

describe("workflowSchema", () => {
  describe("WorkflowData", () => {
    it("returns no error for valid workflow data", () => {
      const data = structuredClone(workflowData1);

      const { error } = WorkflowData.validate(data);

      expect(error).toBeUndefined();
    });

    it("allows statuses to declare whether they close a case", () => {
      const data = structuredClone(workflowData1);
      data.phases[0].stages[0].statuses[0].closes = true;

      const { error } = WorkflowData.validate(data);

      expect(error).toBeUndefined();
    });

    it("allows a dedupe page beside the case pages", () => {
      const data = structuredClone(workflowData1);
      data.pages["application-checks"] = {
        title: "Application checks",
        pageType: "dedupe",
        configuration: {
          content: {
            description: "Applications made against a single business.",
            emptyMessage: "There are no businesses with more than one.",
            headings: { details: "Checks", assignee: "Who" },
          },
          scope: { phase: "PHASE_1", stage: "STAGE_1" },
          groupBy: [{ label: "SBI", value: "$case.payload.identifiers.sbi" }],
          data: { details: { sbi: "@.key.sbi" } },
          columns: { details: [{ component: "text", text: "@.sbi" }] },
          group: {
            header: [{ component: "heading", text: "Check SBI" }],
            assignedToLabel: "Assigned to",
            data: { caseRef: { text: "@.caseRef" } },
            headings: { caseRef: "Case ID" },
            columns: { caseRef: [{ component: "text", text: "@.text" }] },
          },
        },
      };

      const { error } = WorkflowData.validate(data);

      expect(error).toBeUndefined();
    });

    it("rejects a page of an unknown pageType", () => {
      const data = structuredClone(workflowData1);
      data.pages["application-checks"] = { title: "Checks", pageType: "x" };

      const { error } = WorkflowData.validate(data);

      expect(error.details[0].message).toEqual(
        '"pages.application-checks.pageType" must be [dedupe]',
      );
    });

    it("requires tabs to exist in pages.cases.details", () => {
      const data = structuredClone(workflowData1);
      delete data.pages.cases.details.tabs;

      const { error } = WorkflowData.validate(data);
      expect(error.name).toEqual("ValidationError");
      expect(error.details[0].message).equal(
        '"pages.cases.details.tabs" is required',
      );
    });

    it("requires tab content if data exists", () => {
      const data = structuredClone(workflowData1);
      delete data.pages.cases.details.tabs["case-details"].content;

      const { error } = WorkflowData.validate(data);
      expect(error.name).toEqual("ValidationError");
      expect(error.details[0].message).toEqual(
        '"pages.cases.details.tabs.case-details.content" is required',
      );
    });

    it("requires at least one content component in tab", () => {
      const data = structuredClone(workflowData1);
      data.pages.cases.details.tabs["case-details"].content = [];

      const { error } = WorkflowData.validate(data);
      expect(error.name).toEqual("ValidationError");
      expect(error.details[0].message).toEqual(
        '"pages.cases.details.tabs.case-details.content" must contain at least 1 items',
      );
    });

    describe("content validation", () => {
      it("accepts valid content type object", () => {
        const data = structuredClone(workflowData1);
        data.pages.cases.details.tabs["case-details"].content[2].type =
          "object";

        const { error } = WorkflowData.validate(data);
        expect(error).toBeUndefined();
      });

      it("accepts valid content type array", () => {
        const data = structuredClone(workflowData1);
        data.pages.cases.details.tabs["case-details"].content[0].type = "array";

        const { error } = WorkflowData.validate(data);
        expect(error).toBeUndefined();
      });
    });

    describe("externalActions validation", () => {
      it("accepts valid externalActions array", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            description: "Rerun the business rules validation",
            endpoint: "landGrantsRulesRerun",
            display: true,
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error).toBeUndefined();
      });

      it("accepts workflow without externalActions (optional field)", () => {
        const data = structuredClone(workflowData1);
        // externalActions is not defined

        const { error } = WorkflowData.validate(data);
        expect(error).toBeUndefined();
      });

      it("accepts externalActions without optional description field", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            endpoint: "landGrantsRulesRerun",
            display: true,
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error).toBeUndefined();
      });

      it("requires code field in externalAction", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            name: "Run calculations again",
            endpoint: "landGrantsRulesRerun",
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].code" is required',
        );
      });

      it("requires name field in externalAction", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            endpoint: "landGrantsRulesRerun",
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].name" is required',
        );
      });

      it("requires endpoint field in externalAction", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            display: true,
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].endpoint" is required',
        );
      });

      it("requires target field in externalAction", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            display: true,
            endpoint: "landGrantsRulesRerun",
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"ExternalActionTarget" is required',
        );
      });

      it("requires targetNode field in target", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            display: true,
            endpoint: "landGrantsRulesRerun",
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              dataType: "ARRAY",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].target.targetNode" is required',
        );
      });

      it("requires dataType field in target", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            display: true,
            endpoint: "landGrantsRulesRerun",
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].target.dataType" is required',
        );
      });

      it("validates dataType must be 'ARRAY' or 'OBJECT'", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            display: true,
            endpoint: "landGrantsRulesRerun",
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "STRING",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].target.dataType" must be one of [ARRAY, OBJECT]',
        );
      });

      it("requires position field in target", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            display: true,
            endpoint: "landGrantsRulesRerun",
            target: {
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].target.position" is required',
        );
      });

      it("validates place must be provided", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            endpoint: "landGrantsRulesRerun",
            display: true,
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].target.place" is required',
        );
      });

      it("validates place must be 'append' if provided", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            endpoint: "landGrantsRulesRerun",
            display: true,
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
              place: "prepend",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"externalActions[0].target.place" must be [append]',
        );
      });

      it("accepts multiple externalActions", () => {
        const data = structuredClone(workflowData1);
        data.externalActions = [
          {
            code: "RECALCULATE_RULES",
            name: "Run calculations again",
            display: true,
            endpoint: "landGrantsRulesRerun",
            target: {
              position: "PRE_AWARD:REVIEW_APPLICATION:IN_PROGRESS",
              targetNode: "landGrantsRulesRun",
              dataType: "ARRAY",
              place: "append",
            },
          },
          {
            code: "ANOTHER_ACTION",
            name: "Another Action",
            display: true,
            endpoint: "anotherEndpoint",
            target: {
              position: "POST_AWARD:FINAL_REVIEW:COMPLETED",
              targetNode: "anotherNode",
              dataType: "ARRAY",
              place: "append",
            },
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error).toBeUndefined();
      });
    });

    describe("endpoints validation", () => {
      it("accepts valid endpoints array", () => {
        const data = structuredClone(workflowData1);
        data.endpoints = [
          {
            code: "FETCH_RULES_ENDPOINT",
            service: "RULES_ENGINE",
            path: "/applications/{runId}",
            method: "GET",
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error).toBeUndefined();
      });

      it("requires service when endpoints are provided", () => {
        const data = structuredClone(workflowData1);
        data.endpoints = [
          {
            code: "FETCH_RULES_ENDPOINT",
            path: "/applications/{runId}",
            method: "GET",
          },
        ];

        const { error } = WorkflowData.validate(data);
        expect(error.name).toEqual("ValidationError");
        expect(error.details[0].message).toEqual(
          '"endpoints[0].service" is required',
        );
      });
    });
  });
});

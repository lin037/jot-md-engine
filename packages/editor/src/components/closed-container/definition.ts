import type { MarkdownComponentDefinition } from "../contracts.js";
import { stringAttribute } from "../common/dom-renderer.js";
import { closedContainerInteractionAdapter } from "./interaction.js";
import {
  createClosedContainerModel,
  type ClosedContainerModel,
} from "./model.js";

export const closedContainerComponentDefinition:
MarkdownComponentDefinition<ClosedContainerModel> = {
  id: "markdown-closed-container",
  schemaVersion: 1,
  nodeKinds: ["fenced-code", "math-block"],
  createModel: createClosedContainerModel,
  capabilities: {
    static: {
      mount({ node, kind }, context) {
        const source = context.source(node);
        const host = context.document.createElement("div");
        if (kind === "math-block") {
          host.className = "jot-math-block";
          host.append(context.renderMath(node, source));
        } else {
          const pre = context.document.createElement("pre");
          const code = context.document.createElement("code");
          const language = stringAttribute(node, "language");
          if (language) code.dataset["language"] = language;
          code.textContent = source;
          pre.append(code);
          host.append(pre);
          context.prepareCode(node, source, host, code);
        }
        return host;
      },
    },
    interaction: closedContainerInteractionAdapter,
    inspect: true,
  },
};

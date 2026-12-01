function proposalError(code, message) {
  return Object.assign(new Error(message), { code });
}

const missing = () => proposalError('TEMPLATE_PROPOSAL_NOT_FOUND', 'Template proposal not found.');

/**
 * The route authorizes Inspector actions. The repository restricts access
 * to proposals owned by the authenticated Inspector.
 * @ears .sdd/features/kan-6-cpo-inspection-checklist/SPEC.md#REQ-054
 * @ears .sdd/features/kan-6-cpo-inspection-checklist/SPEC.md#REQ-055
 */
export function createTemplateProposalUseCases({ templates, unitOfWork }) {
  function transition(id, actorId, write) {
    return unitOfWork.run(async ({ templates: writer }) => {
      const updated = await write(writer);
      if (updated) return updated;
      if (!await writer.findProposal(id, actorId)) throw missing();
      throw proposalError('TEMPLATE_PROPOSAL_STATE_CONFLICT', 'Proposal cannot be changed in this state.');
    });
  }

  return {
    listTemplateProposals(actorId, query) {
      return templates.listProposals(actorId, query);
    },
    async getTemplateProposal(id, actorId) {
      const proposal = await templates.findProposal(id, actorId);
      if (!proposal) throw missing();
      return proposal;
    },
    createTemplateProposal(actorId, { templateKey, baseRevision, groups }) {
      return unitOfWork.run(({ templates: writer }) =>
        writer.createProposal({ templateKey, baseRevision, groups, submittedBy: actorId }));
    },
    updateTemplateProposal(id, actorId, changes) {
      return transition(id, actorId, (writer) => writer.updateProposalDraft(id, actorId, changes));
    },
    submitTemplateProposal(id, actorId) {
      return transition(id, actorId, (writer) => writer.publishProposal(id, actorId));
    },
  };
}

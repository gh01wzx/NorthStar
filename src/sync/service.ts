import { createHash } from 'node:crypto';
import type { GitHubRepository } from '../shared/github.ts';
import type { LinkedIssue, LinkedPull, LinkedWorkState } from '../shared/linked-work.ts';
import { closesIssue, issueFields } from '../shared/linked-work.ts';
import type { ProjectRepository } from '../projects/repository.ts';
import type { ProjectTransaction } from '../projects/service.ts';
import { ticketDetailsInput } from '../projects/validation.ts';
import type { LinkedWorkRepository } from './repository.ts';

export interface LinkedWorkProvider {
  read(projectId: string, repository: GitHubRepository, number: number): Promise<LinkedIssue>;
  pull(projectId: string, repository: GitHubRepository, number: number): Promise<LinkedPull>;
  // The newest pull request that closes this Issue, merged ones first.
  findPull(projectId: string, repository: GitHubRepository, issueNumber: number): Promise<LinkedPull | null>;
}
export class LinkedWorkError extends Error {}
const LOOK_EVERY = 5 * 60_000, LOOK_AT_ONCE = 10;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
export function createLinkedWorkService(repository: LinkedWorkRepository, projects: ProjectRepository, transaction: ProjectTransaction, provider?: LinkedWorkProvider) {
  const generations = new Map<string, number>();
  const invalidate = (id: string) => { const next = (generations.get(id) ?? 0) + 1; generations.set(id, next); return next; };
  function linked(id: string) {
    const ticket = projects.findTicket(id);
    if (!ticket || ticket.executionMode !== 'codex' || !ticket.coding?.repository || !ticket.coding.issueNumber) throw new LinkedWorkError('Choose a published coding ticket. Manual work has no GitHub sync.');
    return { ticket, repository: ticket.coding.repository, number: ticket.coding.issueNumber };
  }
  function state(id: string): LinkedWorkState {
    const link = linked(id), saved = repository.read(id);
    const local = { title: link.ticket.title, description: link.ticket.description, acceptanceCriteria: link.ticket.acceptanceCriteria };
    const remoteFields = saved.remote ? issueFields(saved.remote, id) : null;
    return { ticketId: id, repository: link.repository, issueNumber: link.number, local, remote: saved.remote,
      pull: saved.pull, pullNumber: saved.pullNumber, lastSuccess: saved.lastSuccess, error: saved.error,
      token: hash({ local, remote: saved.remote, pull: saved.pull, pullNumber: saved.pullNumber, repository: link.repository, issue: link.number }),
      localChanged: saved.baseline ? !same(local, saved.baseline) : null,
      remoteChanged: saved.baseline && remoteFields ? !same(remoteFields, saved.baseline) : null,
      matches: !!remoteFields && same(local, remoteFields), remoteFields };
  }
  // An open pull request asks for a review; a merged one finishes the ticket.
  function follow(id: string, pull: LinkedPull | null, issueClosed: boolean, now: Date) {
    const status = projects.findTicket(id)?.status;
    if (pull?.merged && issueClosed && status !== 'done') projects.setStatus(id, 'done', now.toISOString());
    else if (pull?.state === 'open' && (status === 'backlog' || status === 'in_progress')) projects.setStatus(id, 'review', now.toISOString());
  }
  const looked = new Map<string, number>();
  function consent(id: string, input: unknown) {
    const value = record(input);
    if (value.confirm !== true || value.token !== state(id).token) throw new LinkedWorkError('Refresh this ticket and explicitly confirm the current comparison first.');
    return value;
  }
  async function refresh(id: string) {
    const generation = invalidate(id);
    const link = linked(id), saved = repository.read(id);
    if (!provider) throw new LinkedWorkError('Linked work needs a desktop GitHub connection.');
    try {
      const remote = await provider.read(link.ticket.projectId, link.repository, link.number);
      const pull = saved.pullNumber ? await provider.pull(link.ticket.projectId, link.repository, saved.pullNumber)
        // Without access to pull requests the Issue can still be compared.
        : await provider.findPull(link.ticket.projectId, link.repository, link.number).catch(() => null);
      if (generation !== generations.get(id)) return state(id);
      if (remote.number !== link.number || pull && saved.pullNumber && pull.number !== saved.pullNumber) throw new Error('Identity mismatch');
      transaction(now => {
        // An open pull request found by its text only asks for a look. A merged one is the ticket's.
        const own = saved.pullNumber || pull?.merged && remote.state === 'closed' ? pull : null;
        if (own && !saved.pullNumber) repository.linkPull(id, own);
        repository.refresh(id, remote, own, now.toISOString());
        follow(id, pull, remote.state === 'closed', now);
        const fields = issueFields(remote, id), current = state(id);
        if (!saved.baseline && fields && same(current.local, fields)) repository.baseline(id, fields);
      });
    } catch {
      if (generation !== generations.get(id)) return state(id);
      transaction(() => repository.error(id, 'GitHub could not refresh this identity. Check sign-in, repository access, network or rate limits. Previous successful evidence is retained.'));
    }
    return state(id);
  }
  return {
    state,
    refresh,
    // Looks at the published tickets that are still open, a few at a time and not too often.
    async check(at: number) {
      if (!provider) return;
      const waiting = projects.listProjects().flatMap(project => projects.listTickets(project.id))
        .filter(ticket => ticket.status !== 'done' && ticket.coding?.issueNumber && at - (looked.get(ticket.id) ?? -Infinity) >= LOOK_EVERY).slice(0, LOOK_AT_ONCE);
      for (const ticket of waiting) { looked.set(ticket.id, at); await refresh(ticket.id); }
    },
    edit(id: string, input: unknown) {
      const value = consent(id, input), source = record(value.fields);
      const fields = ticketDetailsInput({ title: source.title, description: source.description, acceptanceCriteria: source.acceptanceCriteria });
      transaction(now => { consent(id, input); invalidate(id); projects.editTicket(id, fields, now.toISOString()); });
      return state(id);
    },
    async acceptRemote(id: string, input: unknown) {
      consent(id, input); const before = state(id), link = linked(id);
      if (!provider || !before.remote) throw new LinkedWorkError('Refresh the GitHub Issue before accepting its fields.');
      let remote: LinkedIssue;
      try { remote = await provider.read(link.ticket.projectId, link.repository, link.number); }
      catch { throw new LinkedWorkError('Could not recheck GitHub. Your local fields are unchanged.'); }
      if (!same(remote, before.remote)) throw new LinkedWorkError('GitHub changed after the comparison. Refresh before choosing its fields.');
      const fields = issueFields(remote, id);
      if (!fields) throw new LinkedWorkError('This Issue does not use the recognized NorthStar fields. Keep local text or correct the Issue on GitHub first.');
      transaction(now => { consent(id, input); invalidate(id); projects.editTicket(id, fields, now.toISOString()); repository.baseline(id, fields); });
      return state(id);
    },
    async linkPull(id: string, input: unknown) {
      const value = consent(id, input), link = linked(id), saved = repository.read(id);
      if (!provider || !Number.isSafeInteger(value.number) || Number(value.number) < 1) throw new LinkedWorkError('Enter a pull request number from this repository.');
      if (saved.pullNumber && saved.pullNumber !== value.number) throw new LinkedWorkError('This ticket already has a linked pull request. Its identity cannot be replaced silently.');
      let pull: LinkedPull;
      try { pull = await provider.pull(link.ticket.projectId, link.repository, value.number as number); }
      catch { throw new LinkedWorkError('Could not inspect this pull request. Keep the existing identity and check GitHub access.'); }
      if (pull.number !== value.number || !closesIssue(pull.body, link.repository, link.number)) {
        throw new LinkedWorkError('The pull request must explicitly close this Issue in the same repository.');
      }
      transaction(now => { consent(id, input); invalidate(id); repository.linkPull(id, pull); follow(id, pull, state(id).remote?.state === 'closed', now); });
      return state(id);
    },
  };
}

/**
 * Per-call prompts of an added dApp (SPEC.md §6.2; docs/dapps.md, "After the
 * agreed mocks": stage 2). A Swarm publish, feed write, signature or send and
 * a Radicle seed, unseed or signed write of a dApp added through the unified
 * sheet are asked in the dApps pane, as one table: the provider, the action,
 * the call's own facts and, where the capability allows it, Auto-approve.
 *
 * This module works out a call's facts from its parameters, each under the
 * label of its row in the specification's registry (`prompts[].rows`), and
 * asks main for the prompt (`dapps:per-call-prompt`). Main takes the prompt's
 * words from the registry (title, line, action, the action's (i), which rows
 * are drawn and in what order), names the dApp, decides whether Auto-approve
 * is offered and records it when the user allows with it switched on. A site
 * without a dApp record never comes here: it keeps the provider's shipped
 * approval screens.
 */

import { compactBytes as formatBytes } from './dapps-sheet.js';

const shown = (value) => (value === undefined || value === null ? '' : String(value));

/** The byte size of a call's payload: a string (UTF-8), an ArrayBuffer or a typed array. */
function byteSize(data) {
  if (data === undefined || data === null) return null;
  try {
    return new Blob([data]).size;
  } catch {
    return data?.length || data?.byteLength || 0;
  }
}

const sizeFact = (data) => {
  const n = byteSize(data);
  return n === null ? null : { label: 'Size', value: formatBytes(n) };
};

const fact = (label, value, mono = false) => {
  const text = shown(value);
  return text ? { label, value: text, ...(mono ? { mono: true } : {}) } : null;
};

function describeSwarm(method, p) {
  switch (method) {
    case 'swarm_publishData':
      return {
        facts: [
          fact('Name', p.name, true),
          fact('Type', p.contentType || 'unknown'),
          sizeFact(p.data),
        ],
      };
    case 'swarm_publishFiles': {
      const files = Array.isArray(p.files) ? p.files : [];
      const paths = files.map((f) => shown(f?.path));
      const more = paths.length > 3 ? ` …and ${paths.length - 3} more` : '';
      const total = files.reduce((n, f) => n + (byteSize(f?.bytes?.data ?? f?.bytes) || 0), 0);
      return {
        facts: [
          fact('Files', `${files.length} file${files.length === 1 ? '' : 's'}`),
          fact('Paths', paths.slice(0, 3).join(', ') + more, true),
          fact('Index', p.indexDocument, true),
          { label: 'Size', value: formatBytes(total) },
        ],
      };
    }
    case 'swarm_publishChunk':
      return {
        facts: [fact('Type', 'Swarm chunk'), sizeFact(p.data)],
      };
    case 'swarm_createFeed':
      return {
        facts: [fact('Feed', p.name, true)],
      };
    case 'swarm_updateFeed':
      return {
        facts: [fact('Feed', p.name || p.feedId, true), fact('Reference', p.reference, true)],
      };
    case 'swarm_writeFeedEntry':
      return {
        facts: [fact('Feed', p.name || p.feedId, true), fact('Index', p.index), sizeFact(p.data)],
      };
    case 'swarm_writeSingleOwnerChunk':
      return {
        facts: [fact('Identifier', p.identifier, true), sizeFact(p.data)],
      };
    case 'swarm_getSigningIdentity':
      return {
        facts: [],
      };
    case 'swarm_sendPss':
      return {
        facts: [
          fact('Topic', p.topic, true),
          fact('Recipient', p.recipient, true),
          fact(
            'Targets',
            p.targets === undefined ? '' : [].concat(p.targets).map(shown).join(', '),
            true
          ),
          sizeFact(p.data),
        ],
      };
    case 'swarm_sendGsoc':
      return {
        facts: [fact('Topic', p.topic, true), sizeFact(p.data)],
      };
    default:
      return null;
  }
}

/**
 * A Radicle signed write. Every parameter main signs with is shown: one the
 * prompt left out (a patch revision, a reply target, labels) is one the page
 * could steer unseen. The text itself is the prompt's content block.
 */
function describeRadicle(method, p) {
  const repo = fact('Repository', p.rid, true);
  switch (method) {
    case 'radicle_seed':
      return {
        facts: [repo],
      };
    case 'radicle_unseed':
      return {
        facts: [repo],
      };
    case 'radicle_createIssue': {
      const labels = p.labels === undefined ? [] : [].concat(p.labels);
      return {
        facts: [repo, fact('Title', p.title), fact('Labels', labels.map(shown).join(', '))],
        content: shown(p.description),
      };
    }
    case 'radicle_commentIssue':
      return {
        facts: [repo, fact('Issue', p.issueId, true), fact('In reply to', p.replyTo, true)],
        content: shown(p.body),
      };
    case 'radicle_editIssueState':
      return {
        facts: [repo, fact('Issue', p.issueId, true), fact('New state', p.state)],
      };
    case 'radicle_commentPatch':
      return {
        // Main signs against revisionId when one is given, not patchId: both are named.
        facts: [repo, fact('Patch', p.patchId, true), fact('Revision', p.revisionId, true)],
        content: shown(p.body),
      };
    default: {
      // A write this prompt has no words for still shows every parameter.
      let detail;
      try {
        detail = JSON.stringify(p);
      } catch {
        detail = '(unreadable parameters)';
      }
      return {
        facts: [repo],
        content: detail,
      };
    }
  }
}

/**
 * What the chrome knows of one call: `{ facts, given, content? }`, or null
 * for a Swarm method no prompt is drawn for. `content` is the text of the
 * prompt's content block, where the call has one. `given` names the
 * parameters the call gave, an empty one counting as not given, as a fact
 * of it would not be drawn: main picks the registry's entry by them where a
 * method has two (SPEC §12.6, `whenParam`).
 */
export function describePerCall(provider, method, params) {
  const p = params && typeof params === 'object' ? params : {};
  const view = provider === 'swarm' ? describeSwarm(method, p) : describeRadicle(method, p);
  if (!view) return null;
  const given = Object.keys(p).filter((name) => shown(p[name]) !== '');
  return { ...view, facts: view.facts.filter(Boolean), given };
}

/**
 * Asks for the prompt and resolves once the user allowed the call, to
 * `{ autoApprove }`: whether they also switched Auto-approve on. Rejects in
 * the providers' own shape: 4001 when the user rejected it (or left it
 * unanswered), main's refusal otherwise.
 */
export async function promptPerCall(tabWebContentsId, provider, method, params) {
  const view = describePerCall(provider, method, params);
  if (!view || !window.dapps?.perCallPrompt)
    throw { code: -32603, message: 'Approval prompt unavailable' };
  const answer = await window.dapps.perCallPrompt(tabWebContentsId, {
    provider,
    method,
    view,
    ...(typeof params?.rid === 'string' ? { rid: params.rid } : {}),
  });
  if (answer?.error) {
    if (answer.error.code !== 4001) throw answer.error;
    // Withdrawn with its document (or left unanswered) is not a refusal.
    const unanswered = answer.error.data?.reason !== 'user_rejected';
    throw {
      code: 4001,
      message: 'User rejected the request',
      ...(unanswered ? { unanswered } : {}),
    };
  }
  return { autoApprove: answer?.result?.autoApprove === true };
}

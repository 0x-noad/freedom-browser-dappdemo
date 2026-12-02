/**
 * Per-call prompts of an added dApp (SPEC.md §6.2; docs/dapps.md, "After the
 * agreed mocks": stage 2). A Swarm publish, feed write, signature or send and
 * a Radicle seed, unseed or signed write of a dApp added through the unified
 * sheet are asked in the dApps pane, as one table: the provider, the action,
 * the call's own facts and, where the capability allows it, Auto-approve.
 *
 * This module works out what the prompt says of a call from its parameters
 * and asks main for the prompt (`dapps:per-call-prompt`), which names the
 * dApp, decides whether Auto-approve is offered and records it when the user
 * allows with it switched on. A site without a dApp record never comes here:
 * it keeps the provider's shipped approval screens.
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
        title: 'Confirm publish',
        wants: 'wants to publish',
        action: p.name ? 'Publish a file' : 'Publish data',
        info: 'Uploads this to the Swarm network through your node. Anyone with its reference can read it. Spends your Swarm postage.',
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
        title: 'Confirm publish',
        wants: 'wants to publish',
        action: 'Publish files',
        info: 'Uploads these files to the Swarm network through your node. Anyone with their reference can read them. Spends your Swarm postage.',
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
        title: 'Confirm publish',
        wants: 'wants to publish',
        action: 'Publish a chunk',
        info: 'Uploads one raw chunk of data to the Swarm network through your node. Spends your Swarm postage.',
        facts: [fact('Type', 'Swarm chunk'), sizeFact(p.data)],
      };
    case 'swarm_createFeed':
      return {
        title: 'Confirm feed',
        wants: 'wants to create a Feed',
        action: 'Create a Feed',
        info: 'Creates a Feed: an address that always points to this dApp’s latest content.',
        facts: [fact('Feed', p.name, true)],
      };
    case 'swarm_updateFeed':
      return {
        title: 'Confirm feed',
        wants: 'wants to update a Feed',
        action: 'Update a Feed',
        info: 'Points the Feed at this reference, so the Feed’s address shows the new content. Spends your Swarm postage.',
        facts: [fact('Feed', p.feedId || p.name, true), fact('Reference', p.reference, true)],
      };
    case 'swarm_writeFeedEntry':
      return {
        title: 'Confirm feed',
        wants: 'wants to write to a Feed',
        action: 'Write a Feed entry',
        info: 'Adds this data to the Feed as a new entry. Spends your Swarm postage.',
        facts: [fact('Feed', p.name || p.feedId, true), fact('Index', p.index), sizeFact(p.data)],
      };
    case 'swarm_writeSingleOwnerChunk':
      return {
        title: 'Confirm signing',
        wants: 'wants to sign a chunk',
        action: 'Sign a chunk',
        info: 'Signs this data with this dApp’s signing identity and publishes it, so others can verify who published it. Spends your Swarm postage.',
        facts: [fact('Identifier', p.identifier, true), sizeFact(p.data)],
      };
    case 'swarm_getSigningIdentity':
      return {
        title: 'Confirm signing',
        wants: 'wants to read its signing identity',
        action: 'Read the signing identity',
        info: 'Tells the dApp the public address of its own signing identity. No key leaves Freedom.',
        facts: [],
      };
    case 'swarm_sendPss':
      return {
        title: 'Confirm message',
        wants: 'wants to send a message',
        action: 'Send a private message',
        info: 'Sends this data over Swarm to one recipient, encrypted for them. Spends your Swarm postage.',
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
        title: 'Confirm message',
        wants: 'wants to send a message',
        action: 'Broadcast a message',
        info: 'Sends this data over Swarm to everyone listening on the topic. Spends your Swarm postage.',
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
        title: 'Confirm seeding',
        wants: 'wants to seed a repository',
        action: 'Seed a repository',
        info: 'Keeps a copy of this repository on your node, shares it with other peers and fetches its updates. Uses your device’s storage and bandwidth.',
        facts: [repo],
      };
    case 'radicle_unseed':
      return {
        title: 'Confirm seeding',
        wants: 'wants to stop seeding a repository',
        action: 'Stop seeding a repository',
        info: 'Your node stops sharing this repository and stops fetching its updates.',
        facts: [repo],
      };
    case 'radicle_createIssue': {
      const labels = p.labels === undefined ? [] : [].concat(p.labels);
      return {
        title: 'Confirm issue',
        wants: 'wants to open an issue as you',
        action: 'Open an issue',
        info: 'Opens this issue on the repository, signed with your Radicle identity. It can’t be recalled once announced.',
        facts: [repo, fact('Title', p.title), fact('Labels', labels.map(shown).join(', '))],
        contentLabel: 'Description',
        content: shown(p.description),
      };
    }
    case 'radicle_commentIssue':
      return {
        title: 'Confirm comment',
        wants: 'wants to comment as you',
        action: 'Comment on an issue',
        info: 'Posts this comment on the issue, signed with your Radicle identity. It can’t be recalled once announced.',
        facts: [repo, fact('Issue', p.issueId, true), fact('In reply to', p.replyTo, true)],
        contentLabel: 'Comment',
        content: shown(p.body),
      };
    case 'radicle_editIssueState':
      return {
        title: 'Confirm change',
        wants: 'wants to change an issue as you',
        action: 'Change an issue’s state',
        info: 'Changes the issue’s state, signed with your Radicle identity. The change can’t be recalled once announced.',
        facts: [repo, fact('Issue', p.issueId, true), fact('New state', p.state)],
      };
    case 'radicle_commentPatch':
      return {
        title: 'Confirm comment',
        wants: 'wants to comment as you',
        action: 'Comment on a patch',
        info: 'Posts this comment on the patch, signed with your Radicle identity. It can’t be recalled once announced.',
        // Main signs against revisionId when one is given, not patchId: both are named.
        facts: [repo, fact('Patch', p.patchId, true), fact('Revision', p.revisionId, true)],
        contentLabel: 'Comment',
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
        title: 'Confirm write',
        wants: 'wants to write as you',
        action: shown(method),
        facts: [repo],
        contentLabel: 'Parameters',
        content: detail,
      };
    }
  }
}

/**
 * What a per-call prompt says of one call: `{ title, wants, action, info?,
 * facts, contentLabel?, content? }`, or null for a method no prompt is drawn
 * for. `info` is what the Action's (i) opens: what this one action does.
 */
export function describePerCall(provider, method, params) {
  const p = params && typeof params === 'object' ? params : {};
  const view = provider === 'swarm' ? describeSwarm(method, p) : describeRadicle(method, p);
  if (!view) return null;
  return { ...view, facts: view.facts.filter(Boolean) };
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

// Cryptographic Ed25519 human sign-off, risk acknowledgement, and end-to-end proof verification.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { insist } from '../shared/workflow-schema.js';
import {
  proofDir,
  evidenceDir,
  sha256,
  canonical,
  digest,
  inside,
  readJson,
  readEvents,
  verifyEvents,
  gitHead,
  treeHash,
  writeAtomic,
} from './store.js';

export const approversDir = '.aigile-proof/approvers';

export const riskRules = new Set([
  'resealed',
  'resealed-in-change',
  'control-runs-off',
  'author-not-independent',
  'mutants-survived',
  'vacuous-tests',
  'gate-workflow-changed',
]);

export function publicKeyFingerprint(publicKeyPem) {
  const key = crypto.createPublicKey(publicKeyPem);
  insist(key.asymmetricKeyType === 'ed25519', `Unsupported key type: ${key.asymmetricKeyType} (expected ed25519)`);
  const der = key.export({ type: 'spki', format: 'der' });
  return sha256(der);
}

/** Generate an Ed25519 key pair for human sign-off. Private key is written with mode 0600. */
export function generateKeypair({ privatePath, publicPath, force = false } = {}) {
  insist(privatePath && publicPath, 'keygen requires --out <private.pem> and --pub <public.pem>');
  const priv = path.resolve(privatePath);
  const pub = path.resolve(publicPath);
  insist(!fs.existsSync(priv) || force, `Private key already exists: ${priv} (use --force to overwrite)`);
  insist(!fs.existsSync(pub) || force, `Public key already exists: ${pub} (use --force to overwrite)`);

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fingerprint = publicKeyFingerprint(publicKey);

  fs.mkdirSync(path.dirname(priv), { recursive: true });
  if (fs.existsSync(priv)) fs.unlinkSync(priv);
  fs.writeFileSync(priv, privateKey, { flag: 'wx', mode: 0o600 });
  if (process.platform !== 'win32') fs.chmodSync(priv, 0o600);
  writeAtomic(pub, publicKey);

  return { algorithm: 'ed25519', fingerprint, privatePath: priv, publicPath: pub };
}

/** Risk finding rules in the latest evidence that a human must explicitly acknowledge. */
export function collectRisks(evidence) {
  if (!evidence?.findings) return [];
  const rules = new Set();
  for (const finding of evidence.findings) {
    if (riskRules.has(finding.rule)) rules.add(finding.rule);
  }
  return [...rules].sort();
}

/** Canonical approval payload signed by the human's Ed25519 key. */
export function approvalPayload({ evidenceDigest, head, tree, human, note = null, acknowledgedRisks = [] }) {
  return {
    type: 'aigile-proof-approval-v1',
    evidence: evidenceDigest,
    head: head ?? null,
    tree,
    human,
    note: note ?? null,
    acknowledgedRisks: [...new Set(acknowledgedRisks)].sort(),
  };
}

export function signApproval(payload, privateKeyPem) {
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  insist(privateKey.asymmetricKeyType === 'ed25519', `Unsupported signing key type: ${privateKey.asymmetricKeyType} (expected ed25519)`);
  const publicKeyObj = crypto.createPublicKey(privateKey);
  const publicKey = publicKeyObj.export({ type: 'spki', format: 'pem' });
  const fingerprint = publicKeyFingerprint(publicKey);
  const message = Buffer.from(canonical(payload), 'utf8');
  const signature = crypto.sign(null, message, privateKey).toString('base64');
  return { algorithm: 'ed25519', fingerprint, publicKey, signature };
}

export function verifyApprovalSignature(payload, signatureRecord, authorizedFingerprints = null) {
  if (!signatureRecord || typeof signatureRecord !== 'object') {
    return { valid: false, reason: 'Missing signature record' };
  }
  if (signatureRecord.algorithm !== 'ed25519') {
    return { valid: false, reason: `Unsupported signature algorithm: ${signatureRecord.algorithm}` };
  }
  if (typeof signatureRecord.publicKey !== 'string' || typeof signatureRecord.signature !== 'string') {
    return { valid: false, reason: 'Malformed signature record' };
  }
  let computedFingerprint;
  let keyObj;
  try {
    keyObj = crypto.createPublicKey(signatureRecord.publicKey);
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      return { valid: false, reason: `Unsupported key type: ${keyObj.asymmetricKeyType}` };
    }
    computedFingerprint = publicKeyFingerprint(signatureRecord.publicKey);
  } catch (error) {
    return { valid: false, reason: `Invalid public key: ${error.message}` };
  }
  if (signatureRecord.fingerprint !== computedFingerprint) {
    return { valid: false, reason: 'Public key fingerprint mismatch' };
  }
  if (authorizedFingerprints && !authorizedFingerprints.has(computedFingerprint)) {
    return { valid: false, reason: `Signing key ${computedFingerprint.slice(0, 16)} is not in the authorized keys set` };
  }
  const message = Buffer.from(canonical(payload), 'utf8');
  const ok = crypto.verify(null, message, keyObj, Buffer.from(signatureRecord.signature, 'base64'));
  if (!ok) return { valid: false, reason: 'Ed25519 signature verification failed' };
  return { valid: true, fingerprint: computedFingerprint };
}

export function loadAuthorizedFingerprints(root, authorizedKeyPath = null) {
  const keys = new Set();
  if (authorizedKeyPath) {
    const resolved = path.resolve(root, authorizedKeyPath);
    insist(fs.existsSync(resolved), `Authorized public key not found: ${authorizedKeyPath}`);
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(resolved).filter(name => name.endsWith('.pub') || name.endsWith('.pem')).sort()) {
        keys.add(publicKeyFingerprint(fs.readFileSync(path.join(resolved, entry), 'utf8')));
      }
    } else {
      keys.add(publicKeyFingerprint(fs.readFileSync(resolved, 'utf8')));
    }
    return keys;
  }
  const dir = inside(root, approversDir);
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir).filter(name => name.endsWith('.pub') || name.endsWith('.pem')).sort()) {
    const filename = path.join(dir, entry);
    if (fs.lstatSync(filename).isFile()) {
      keys.add(publicKeyFingerprint(fs.readFileSync(filename, 'utf8')));
    }
  }
  return keys.size ? keys : null;
}

/**
 * End-to-end deterministic verification of .aigile-proof/ state on disk.
 * Used by both `aigile-proof verify` and the `proof-pass` workflow guard.
 */
export function verifyProofState(root, { requireApproval = false, requireSigned = false, authorizedKeyPath = null } = {}) {
  const problems = [];
  const events = readEvents(root);
  const chain = verifyEvents(events);
  if (!chain.ok) {
    problems.push(`Event log hash chain broken at record ${chain.brokenAt}`);
  }

  const evidence = readJson(root, `${evidenceDir}/latest.json`);
  if (!evidence) {
    problems.push('No proof gate evidence found (.aigile-proof/evidence/latest.json); run `aigile-proof gate` first');
    return { ok: false, evidenceDigest: null, decision: null, head: null, tree: null, signed: false, approvals: [], problems };
  }
  const evidenceDigest = digest(evidence);
  const gateEvent = events.find(event => event.type === 'gate' && event.evidence === evidenceDigest);
  if (!gateEvent) {
    problems.push('Latest evidence digest does not match any gate event in events.jsonl');
  }
  if (evidence.decision !== 'PASS') {
    problems.push(`Latest gate decision is ${evidence.decision}; PASS is required`);
  }

  const currentHead = gitHead(root);
  const currentTree = treeHash(root);
  if (currentHead !== evidence.git?.head) {
    problems.push(`Git HEAD changed since gate run (${evidence.git?.head || 'none'} -> ${currentHead || 'none'})`);
  }
  if (currentTree !== evidence.git?.tree) {
    problems.push('Working tree changed after the proof gate ran; rerun `aigile-proof gate`');
  }

  let authorized = null;
  try {
    authorized = loadAuthorizedFingerprints(root, authorizedKeyPath);
  } catch (error) {
    problems.push(error.message);
  }

  const matchingApprovals = events.filter(event => event.type === 'approve' && event.evidence === evidenceDigest);
  const verifiedApprovals = [];
  const requiredRisks = collectRisks(evidence);

  for (const event of matchingApprovals) {
    const human = event.by?.human;
    const acknowledged = Array.isArray(event.acknowledgedRisks) ? event.acknowledgedRisks : [];
    const missingRisks = requiredRisks.filter(rule => !acknowledged.includes(rule));
    if (missingRisks.length) {
      problems.push(`Approval by ${human || 'unknown'} did not acknowledge risks: ${missingRisks.join(', ')}`);
      continue;
    }
    if (event.signature) {
      const payload = approvalPayload({
        evidenceDigest,
        head: evidence.git?.head,
        tree: evidence.git?.tree,
        human,
        note: event.note ?? null,
        acknowledgedRisks: acknowledged,
      });
      const check = verifyApprovalSignature(payload, event.signature, authorized);
      if (!check.valid) {
        problems.push(`Invalid approval signature for ${human || 'unknown'}: ${check.reason}`);
      } else {
        verifiedApprovals.push({ human, at: event.at, signed: true, fingerprint: check.fingerprint, acknowledgedRisks: acknowledged });
      }
    } else {
      verifiedApprovals.push({ human, at: event.at, signed: false, fingerprint: null, acknowledgedRisks: acknowledged });
    }
  }

  const hasValidSigned = verifiedApprovals.some(entry => entry.signed);
  if (requireSigned && !hasValidSigned) {
    problems.push('A valid Ed25519-signed human approval bound to this evidence digest is required');
  } else if (requireApproval && !verifiedApprovals.length) {
    problems.push('Human approval bound to this evidence digest is required');
  }

  return {
    ok: problems.length === 0,
    evidenceDigest,
    decision: evidence.decision,
    head: currentHead,
    tree: currentTree,
    signed: hasValidSigned,
    approvals: verifiedApprovals,
    risks: requiredRisks,
    problems,
  };
}

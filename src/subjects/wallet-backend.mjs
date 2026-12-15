// Subject: wallet-backend's indexer, the kit's one real downstream consumer.
//
// Every other subject in this kit is a decoder or the shared ingestion layer.
// This one is a service built on top of that layer, which is the audience the
// hardening guide is written for, so measuring it is the point rather than a
// bonus. It is driven through the two processors its ingestion calls on every
// transaction: participants, which decides which accounts a transaction touched,
// and token transfer, which decides what moved.
//
// It answers few shapes on purpose. The adapter reports only what wallet-backend
// itself derives, and declines the rest with a reason, because a conformance kit
// that stretches an adapter to produce an answer measures the adapter. An
// earlier draft of this one did exactly that and reported amounts that were
// twice the truth; the shapes that survived are the ones checked against the
// canonical answer afterwards.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ask, requestFor, binaryExists } from '../external.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BINARY = process.env.READBACK_WALLET_BACKEND_BINARY
  ?? path.join(root, 'adapters', 'wallet-backend', 'readback-wallet-backend');

export default {
  id: 'wallet-backend',
  subject_class: 'indexer',
  describe: "wallet-backend's participants and token transfer processors, called as a library",
  // Written by scripts/wallet-backend.mjs from the checkout it built against,
  // not typed here. A measurement's identity has to move when the thing
  // measured does.
  version: `stellar/wallet-backend ${(() => {
    try {
      return fs.readFileSync(
        path.join(root, 'adapters', 'wallet-backend', 'REVISION'), 'utf8',
      ).trim();
    } catch {
      return 'revision unknown, the adapter was not built by its own script';
    }
  })()}`,

  async available() {
    if (await binaryExists(BINARY)) return true;
    return {
      reason: 'the wallet-backend adapter is not built; run `npm run build:wallet-backend`, '
        + 'which clones wallet-backend at its pinned revision and builds the adapter inside it',
    };
  },

  async answer(shape, fixture) {
    return ask(BINARY, requestFor(shape, fixture));
  },
};

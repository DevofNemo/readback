// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback

/**
 * Whether a string is a release tag, as in v30.0 or v31.0-rc.1.
 *
 * protocol-diff.mjs uses the tag as the name of a cache folder that it deletes
 * and clones again, so nothing that could name another place may pass.
 */
export const isReleaseTag = (s) => /^v\d+(?:\.\d+)*(?:-[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*)?$/.test(s);

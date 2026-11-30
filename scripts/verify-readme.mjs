// verify-readme.mjs — re-checks every on-chain and link claim in README.md.
// Run:  node scripts/verify-readme.mjs
// Exit 0 = every claim still holds. Exit 1 = something drifted; fix the
// README (and the code, if the code is what moved) in the same commit.
//
// What it checks:
//   1. Diana EVM chain id is 9800 and blocks are advancing past the deploy.
//   2. The vault bytecode on chain is byte-identical to a fresh Foundry
//      build of the current source (contracts/out artifact), 9,179 bytes,
//      keccak256 0x65ada0965f9a9caee94c9c756c25bcca820ba890ead389b5cbcb6d6e7011817c.
//   3. The deploy receipt: status 1, block 10952769, from the deployer,
//      contractAddress == the vault address.
//   4. Every transaction hash cited in the README: receipt exists, status
//      and block match the table below (attack txs are EXPECTED to revert).
//   5. Live request counts never go backwards vs the README baseline
//      (total >= 10, released >= 2, vetoed >= 3); current counts are printed.
//      5b. The live-2 secret still reads k=2, delay 10, 3 members, and the
//      README's ciphertext hash — via getSecret, not a receipt.
//   6. Every link in the README answers HTTP 200 (site, explorer, QCAI
//      report, repo). The QCAI report page is a JS app: HTTP 200 proves the
//      report URL is live; the score itself is pinned in
//      docs/audit/stage-1-2026-11-29.json (raw QCAI API response) and the
//      script checks that file still says 85 / MEDIUM / 0C-1H-2M-1L-1I.
//   7. No 64-hex hash appears in README.md that is not in the table below
//      (a new hash must be verified and added here first).
//
// No secrets, no wallet, no signing. Read-only RPC + public HTTP.
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RPC = "https://evm-testnet.qore.host";
const VAULT = "0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4";
const DEPLOY_TX = "0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf";
const DEPLOYER = "0xb9c49f02fbcfad4390a255f5647410e2e38d0d48";
const DEPLOY_BLOCK = 10952769;
const EXPECTED_CODE_BYTES = 9179;
const EXPECTED_CODE_KECCAK = "0x65ada0965f9a9caee94c9c756c25bcca820ba890ead389b5cbcb6d6e7011817c";

// hash -> [expected block, expected status]  (status 1 = success, 0 = reverted attack)
const TX = {
  // deploy + superseded first vault
  "0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf": [10952769, 1],
  "0xa901ee67c050e6db3e7429ebc0f63cd3ec954671a8712e6bbdbc2b3c7f358165": [10946013, 1],
  // live-test.mjs 29/29 on the redeployed vault (requests 3-6) — probes/PROBES.md
  "0xa4b350c757622c51e6a21daa96404918460f82b7cd3317c0decabe28fe77fe2b": [10952878, 1],
  "0x40e16712fdf5f420f0078ff31f614a34adc1515900eda4231e87875f8241ed4c": [10952880, 1],
  "0xdfba8ac528f8197d5ae4961d759e0a9d8cffd8435405b262f5e54c071fb24540": [10952882, 1],
  "0x2ea131a1fb41d8f9fbcd040b4c67a49f44262e5e790ecc49991229222d24e5ab": [10952883, 1],
  "0xa4dc4f7135924a952a53623f8dfc33aa3e1eae735f90ba80a5776b196bd30634": [10952885, 0],
  "0x9780876a083ba9291b3c12e87aa99f37a2b87c46cdf5203533ad4620d6b4a4f2": [10952886, 0],
  "0x2f4e95594c60210fd1ca4dc8518f3c1616110627d32a91f1ed28a1686c6d5882": [10952887, 1],
  "0x2b4778c4719077880704d7ed1f25b1c4e8ea8d1f825b0caa14ad9c4bc651be04": [10952889, 1],
  "0xe6f320d7035470e74e98b1ff9c679d8bbb8ac5c4078c933360e8d5d401ffe55a": [10952890, 0],
  "0xfd976dfc4ca18c5259880a90c618e22525faf0a3d4b816b73f85dc870c2e8ce8": [10952891, 1],
  "0xbd0582137068469ed7825a3353c12cfd371e4497af304862e16799717c496cda": [10952892, 0],
  "0x468906561c4fc900222d126071c4ff310674a6c982bb5f0ed8ba82f44a73a1db": [10952894, 1],
  "0xa0e97b72b26b969f29b7c1a5aab6a7947362eaab141ade894a254cc05f86525e": [10952896, 1],
  "0xd944f20ff0ce88997451242c87acd42e526baadcda4093c04a148855894607d9": [10952898, 1],
  "0xb6ff8fa8d767d2bdf52c9783ccb8b7a44e2a3cf959c9ac549326a35d62ee79e1": [10952900, 0],
  "0xf5965f445cdae81f28efeb3a8e733aa498f3ee81550f22a83979f335625fe9f7": [10952901, 0],
  "0x95c95eb57522770958c78ce8e12d00eb50289552d0f69b7ae019efc95fc3104e": [10952903, 0],
  "0x5c087aed8e3776b0034480d7fdc5bea7d7948d56fb304cac88ac6f2a4148e702": [10952904, 1],
  "0xb313e25285559270fc6197ea811413b4ba305ebfa09738ccf1bf1d9a0b93dbe9": [10952906, 1],
  "0x8f59097fe7ca74fa83cfaa55f54fd497e8076c3f017df3aa04c7a0ec9385ca67": [10952911, 1],
  "0x172bc685f92404705e9d7c3f5079327f9f6e1fe8f46237292847882620542e9b": [10952913, 0],
  "0x18c4884ef56fe97aa86c420e63cec55236aad0f20c8cd7956dc2bc2d3fc5d638": [10952914, 1],
  "0xdb144897ca43854eabaa04b075d30a1600f9a8e61a3df4f53a049ab37afbaef1": [10952937, 0],
  // CLI live-2 run, requests 7-9 + member KEM cards — docs/CLI_E2E_LIVE.md
  "0x89aea188293d9db93e08518db5252bd5401880fa7bb0475cbb6cdc414d88a8fa": [10953024, 1],
  "0x8906ee0584f54124a28cfbced3bdbeb1391a04ef9f5265ad663ceb4599aeb592": [10953027, 1],
  "0xc25c08041fedb3c8557450934f90e82b9b604161f24a3897e74cf0a91ea46014": [10953029, 1],
  "0x1d6f399c9ea61cc3387af2ffe1162561fe4033769a90f6af6e85af062fa6ba13": [10953016, 1],
  "0xbb7d000db6ec1e5dd019b133b924cb7c69df23461347451cb54fbe6b81d9f70b": [10953032, 1],
  "0x1c8117763d63a5f37fc4bd2c7a9163e1e3ea1dbdb894b9214b2745d86c7e28cd": [10953037, 1],
  "0x7c0a92c9d1de0605ca51645c24ae23f7cbddecb7d9c4cdd6e15c4f060131f301": [10953040, 1],
  "0x347c2da2c649345809df3396289b23c0b71377b2bd23ef7d498b06a745ceb721": [10953043, 1],
  "0xad29dc0cbcff2594d9d2abffd953f72ac37708810ed054255fdb40b68325ecd6": [10953045, 1],
  "0x31b9c069092a20dc4472d9948699f3bb001082ebbfdaca72b95cffa513ee2b95": [10953057, 1],
  "0xa7c3c6be775f5669b8c2fb40e50261c18f19f1426919fca49c7bbced99264de4": [10953062, 1],
  "0xe89ffa5aa658bf8146edd00835168f4c485698493081b334aeca14ba2b7d5a76": [10953065, 1],
  "0x2560f835078751d20049ea9f35d945bff6665796b7bd0f6981ab6a3637df38a2": [10953068, 1],
  "0x2a3ca8ada21377fdb5e86c698bc5ae5fd35bc8cc13ddd0609f1c44a29eb03078": [10953071, 1],
  "0x42e5a7e88fcab7db5890585591c20ed422c7c3a7c7a509ceca6d259c511a62d2": [10953077, 1],
  "0xb6b71a2e71731b0cd439043760982a98311c914a225b1fe533ab505735977883": [10953080, 1],
  "0x22a8856dc71c6c05ce633feee9e1674c9ae2ccfb13b6ce16bc8141f3d83ca046": [10953083, 1],
  // Full release #15, 30 Nov 2026 — first full path on the fixed +600-block expiry
  "0x05fd0f40a2cdb35d762a09baea1e2e392372897056cede209221ddfd813fb19d": [11003566, 1],
  "0xf41a09677264a22292109181b3526452c25dc1ce9eb0dd91c89e8fdf5580313e": [11003581, 1],
  "0x980c822d7aa75e020cab56d74d49c2edbfbacf2ee959bcd6e3735d2852a9a8a6": [11003602, 1],
  "0x4533e6d74282dcfcb0a842b719fd8ff2d92db257b053aeffd3d4695ce25d3fbd": [11003622, 1],
  "0xbae57554ef91f33ba3fb1465f71235039f16ff22e4b524994e34ebd600d0cf20": [11003645, 1],
  "0x2476d2d8f7b2f2b3b012dd2caaf4aadc16cd3815a62e78975d0f944048bcdda5": [11003660, 1],
  // Pattern C re-run, 30 Nov 2026 — throwaway vault 0x5629bcc6…, request #0
  "0xea526f90f2405c0367ad58e9b6893a4a75dd1b2a3e2286c845eb2ce2899278e5": [11003969, 1],
  "0x1bf7a845de1f10fa5eb951e681544d97a2857b1b95f35c338d8ab000ce69c7cd": [11003973, 1],
  "0x01c437fdf123ed8d397e60bd897f6c443ae0965e2e7865dadf1bbeb2cab4bdf2": [11003974, 1],
  "0x60e638f02130a8e67ae84ffa03b34c3b6d5be0165ab24e02d685a988a98c2ae9": [11004094, 1],
};

// Non-transaction 32-byte values cited in the README (secret id, ciphertext
// hash). Verified on chain via getSecret, not via receipts.
const SECRET_ID = "0xa5d632e5b69f986fd3b3949a3b2b4c0dc955b68de999a8a535308f1c7f24ac6e";
const CIPHERTEXT_HASH = "0xd90dcd325336812e4d790f0454b865c6d262b26897a28a9a597aa4469a8b97d6";
const NON_TX_HASHES = new Set([SECRET_ID.toLowerCase(), CIPHERTEXT_HASH.toLowerCase(), EXPECTED_CODE_KECCAK.toLowerCase()]);
// New requests may appear, so counts may only grow — never shrink.
const BASELINE = { total: 10, pending: 3, delay: 2, released: 2, vetoed: 3 };

const LINKS = [
  "https://lockstep-app.vercel.app/",
  "https://explore.qore.network/address/0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4?network=testnet",
  "https://explore.qore.network/tx/0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf",
  "https://dashboard.qorechain.io/audits/QCAIA-1795977205123-51B2FD27",
  "https://github.com/goat-dev8/lockstep",
];

let failures = 0;
let checks = 0;
const ok = (msg) => { checks++; console.log(`  PASS ${msg}`); };
const fail = (msg) => { failures++; checks++; console.log(`  FAIL ${msg}`); };

async function rpc(method, params) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

async function main() {
  console.log("Lockstep README verification — " + new Date().toISOString());

  // 1. Chain
  const chainId = parseInt(await rpc("eth_chainId", []), 16);
  const block = parseInt(await rpc("eth_blockNumber", []), 16);
  chainId === 9800 ? ok(`chainId 9800`) : fail(`chainId ${chainId} != 9800`);
  block > DEPLOY_BLOCK ? ok(`block ${block} > deploy block ${DEPLOY_BLOCK}`) : fail(`block ${block} not past deploy`);

  // 2. Bytecode vs fresh-build artifact
  const code = await rpc("eth_getCode", [VAULT, "latest"]);
  const codeBytes = (code.length - 2) / 2;
  codeBytes === EXPECTED_CODE_BYTES ? ok(`eth_getCode ${codeBytes} bytes`) : fail(`eth_getCode ${codeBytes} bytes != ${EXPECTED_CODE_BYTES}`);
  const artifactPath = join(ROOT, "contracts/out/LockstepVault.sol/LockstepVault.json");
  if (existsSync(artifactPath)) {
    const art = JSON.parse(readFileSync(artifactPath, "utf8"));
    const built = art.deployedBytecode.object.toLowerCase();
    code.toLowerCase() === built
      ? ok(`on-chain code == fresh Foundry build artifact (byte-identical)`)
      : fail(`on-chain code DIFFERS from contracts/out artifact — redeploy or rebuild`);
    // keccak, via ethers if available (web/node_modules), else skip with a note
    try {
      const { keccak256 } = await import(join(ROOT, "web/node_modules/ethers/lib.esm/index.js"));
      const k = keccak256(code);
      k.toLowerCase() === EXPECTED_CODE_KECCAK
        ? ok(`code keccak256 ${k}`)
        : fail(`code keccak256 ${k} != ${EXPECTED_CODE_KECCAK}`);
    } catch { console.log("  SKIP keccak check (ethers not resolvable); byte-compare above already covers it"); }
  } else {
    fail(`Foundry artifact missing at ${artifactPath} — run 'forge build' in contracts/`);
  }

  // 3. Deploy receipt
  const rc = await rpc("eth_getTransactionReceipt", [DEPLOY_TX]);
  if (!rc) fail(`deploy receipt not found`);
  else {
    parseInt(rc.status, 16) === 1 ? ok(`deploy receipt status 1`) : fail(`deploy receipt status ${rc.status}`);
    parseInt(rc.blockNumber, 16) === DEPLOY_BLOCK ? ok(`deploy block ${DEPLOY_BLOCK}`) : fail(`deploy block ${parseInt(rc.blockNumber, 16)}`);
    rc.from.toLowerCase() === DEPLOYER ? ok(`deployer ${DEPLOYER}`) : fail(`deployer ${rc.from}`);
    rc.contractAddress.toLowerCase() === VAULT ? ok(`contractAddress == vault`) : fail(`contractAddress ${rc.contractAddress}`);
    parseInt(rc.gasUsed, 16) === 2500000 ? ok(`deploy gasUsed 2,500,000`) : fail(`deploy gasUsed ${parseInt(rc.gasUsed, 16)}`);
  }

  // 4. Every cited tx
  for (const [hash, [expBlock, expStatus]] of Object.entries(TX)) {
    const r = await rpc("eth_getTransactionReceipt", [hash]);
    if (!r) { fail(`tx ${hash.slice(0, 14)}… no receipt`); continue; }
    const b = parseInt(r.blockNumber, 16), s = parseInt(r.status, 16);
    b === expBlock && s === expStatus
      ? ok(`tx ${hash.slice(0, 14)}… block ${b} status ${s}`)
      : fail(`tx ${hash.slice(0, 14)}… block ${b} (want ${expBlock}) status ${s} (want ${expStatus})`);
  }

  // 5. Live request counts (ethers for eth_call decoding)
  try {
    const { JsonRpcProvider, Contract } = await import(join(ROOT, "web/node_modules/ethers/lib.esm/index.js"));
    const c = new Contract(VAULT, [
      "function nextRequestId() view returns (uint256)",
      "function getRequest(uint256) view returns (bytes32,address,uint256,uint256,uint256,uint256,uint8)",
    ], new JsonRpcProvider(RPC));
    const n = Number(await c.nextRequestId());
    const counts = { pending: 0, delay: 0, released: 0, vetoed: 0 };
    const names = ["pending", "delay", "released", "vetoed"];
    for (let i = 0; i < n; i++) counts[names[Number((await c.getRequest(i))[6])]]++;
    console.log(`  INFO live counts at block ${block}: total ${n} — pending ${counts.pending}, delay ${counts.delay}, released ${counts.released}, vetoed ${counts.vetoed}`);
    n >= BASELINE.total ? ok(`total requests ${n} >= baseline ${BASELINE.total}`) : fail(`total requests ${n} < baseline ${BASELINE.total}`);
    for (const k of Object.keys(counts))
      counts[k] >= BASELINE[k] ? ok(`${k} ${counts[k]} >= baseline ${BASELINE[k]}`) : fail(`${k} ${counts[k]} < baseline ${BASELINE[k]}`);
  } catch (e) { fail(`live counts read failed: ${e.message}`); }

  // 5b. Live secret live-2 matches the README (k, delay, members, ciphertext hash)
  try {
    const { JsonRpcProvider, Contract } = await import(join(ROOT, "web/node_modules/ethers/lib.esm/index.js"));
    const c = new Contract(VAULT, [
      "function getSecret(bytes32) view returns (address[],uint8,uint16,bytes32[],bytes32)",
    ], new JsonRpcProvider(RPC));
    const s = await c.getSecret(SECRET_ID);
    Number(s[1]) === 2 ? ok(`live-2 secret k=2`) : fail(`live-2 secret k=${s[1]}`);
    Number(s[2]) === 10 ? ok(`live-2 secret delayBlocks=10`) : fail(`live-2 secret delayBlocks=${s[2]}`);
    s[0].length === 3 ? ok(`live-2 secret has 3 members`) : fail(`live-2 secret members=${s[0].length}`);
    s[4].toLowerCase() === CIPHERTEXT_HASH
      ? ok(`live-2 ciphertextHash ${CIPHERTEXT_HASH.slice(0, 14)}…`)
      : fail(`live-2 ciphertextHash ${s[4]} != ${CIPHERTEXT_HASH}`);
  } catch (e) { fail(`live-2 secret read failed: ${e.message}`); }

  // 5c. Member KEM keys registered on chain (track condition "registered
  //      recipient keys", 30 Nov 2026) — REST registry + tx receipts.
  const KEM = [
    { member: "member2", addr: "qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp", tx: "0334C4D3C7CFBC38AA194A9C3E122D51B38D3CF68B54BB55F004FF22E61B9764", height: 11009522 },
    { member: "member0", addr: "qor1xwuh0jju4vqrltdfwnhjlg4m32s8qt0z99g4yr", tx: "3576D2085E05998CA3CED26DC958E71FB316DE410B1F7BA0E569F492C5633909", height: 11009557 },
    { member: "member1", addr: "qor1mwg7fkdr4rwr80t4wutlfmfrht02hkqyezsszr", tx: "3CB5CBFB44BE5D07F301D8F1764D7D8C3BCC020A99F4C214C5ED851FAABD36D8", height: 11009564 },
  ];
  for (const k of KEM) {
    try {
      const r = await fetch(`https://api-testnet.qore.host/qorechain/pqc/v1/kem/${k.addr}`);
      const j = await r.json();
      const alg = j.key?.algorithm_name ?? j.algorithm_name;
      j.found === true && alg === "mlkem1024"
        ? ok(`KEM ${k.member} registered (mlkem1024)`)
        : fail(`KEM ${k.member} registry: found=${j.found} alg=${alg}`);
    } catch (e) { fail(`KEM ${k.member} registry read failed: ${e.message}`); }
    try {
      const r = await fetch(`https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/${k.tx}`);
      const j = await r.json();
      const tr = j.tx_response;
      Number(tr?.code) === 0 && Number(tr?.height) === k.height
        ? ok(`KEM ${k.member} tx ${k.tx.slice(0, 10)}… code 0 height ${k.height}`)
        : fail(`KEM ${k.member} tx: code=${tr?.code} height=${tr?.height} (want 0 / ${k.height})`);
    } catch (e) { fail(`KEM ${k.member} tx read failed: ${e.message}`); }
  }

  // 6. Links + QCAI pin
  for (const url of LINKS) {
    try {
      const r = await fetch(url, { method: "GET", redirect: "follow" });
      r.status === 200 ? ok(`HTTP 200 ${url}`) : fail(`HTTP ${r.status} ${url}`);
    } catch (e) { fail(`fetch failed ${url}: ${e.message}`); }
  }
  const qcai = JSON.parse(readFileSync(join(ROOT, "docs/audit/stage-1-2026-11-29.json"), "utf8"));
  qcai.overallScore === 85 && qcai.riskLevel === "MEDIUM" && qcai.criticalCount === 0 &&
  qcai.highCount === 1 && qcai.mediumCount === 2 && qcai.lowCount === 1 && qcai.infoCount === 1
    ? ok(`QCAI pin: 85/100 MEDIUM (0C/1H/2M/1L/1I), ${qcai.auditId}`)
    : fail(`QCAI pin drifted: ${JSON.stringify({ s: qcai.overallScore, r: qcai.riskLevel })}`);

  // 7. No unverified hash in README.md
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const hashes = [...new Set(readme.match(/0x[0-9a-f]{64}/g) || [])];
  const unknown = hashes.filter((h) => !(h.toLowerCase() in TX) && !NON_TX_HASHES.has(h.toLowerCase()));
  unknown.length === 0
    ? ok(`all ${hashes.length} 64-hex hashes in README.md are in the verified table`)
    : fail(`unverified hashes in README.md: ${unknown.join(", ")} — add to TX table after receipt check`);
  for (const must of [VAULT, DEPLOY_TX, "QCAIA-1795977205123-51B2FD27", "lockstep-app.vercel.app"])
    readme.includes(must) ? ok(`README contains ${must.slice(0, 30)}…`) : fail(`README missing ${must}`);

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures) { console.log("RESULT: FAIL — update the README/code, then re-run."); process.exit(1); }
  console.log("RESULT: PASS — every README claim holds.");
}

main().catch((e) => { console.error("FATAL", e); process.exit(1); });

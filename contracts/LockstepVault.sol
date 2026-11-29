// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title LockstepVault — break-glass vault: a secret opens only when k of n
/// members approve on chain, after a delay window in which any member can veto.
/// @notice Testnet only (qorechain-diana, EVM chain id 9800). No mainnet claim.
/// The demo secret is a sandbox credential created for this purpose, never a
/// real production credential.
/// @dev Approvals are real ML-DSA-87 signatures checked on chain through the
/// QoreChain PQC precompiles (0x...0a01 verify, 0x...0a02 key status).
/// Member keys are read from the chain (pqcKeyStatus), never supplied by the
/// caller, so a signature only counts against the member's registered key.
/// Design corrections applied (judge review, 29 Nov 2026):
///  - createSecret stores the member list (B-CRIT-1): approve(memberIdx)
///    resolves the member address and its registered key from storage.
///  - resealCommit is ML-DSA-signed by the resealing member (B-CRIT-2),
///    first-write-wins per memberIdx; only approvers may reseal.
///  - requests carry an expiryBlock set at creation (B-HIGH-1); approvals,
///    vetoes and reseals all reject after it. expiryBlock must cover the
///    delay (expiryBlock > block.number + delayBlocks at creation).
///  - the signature message encoding is fixed byte-for-byte (B-HIGH-2) and
///    the vault itself exposes the exact message builders as view functions,
///    so the CLI signs exactly what the contract verifies — one source of
///    truth, no drift.
///  - release() requires resealCount >= k (B-HIGH-3): no Released event
///    without k re-sealed shares committed on chain.
///  - a veto ends the REQUEST only (B-HIGH-4): the secret stays usable and a
///    new request may be opened. A veto is not withdrawable.
///  - precompile return data is length-checked (B-MED-1); key/signature
///    lengths (2592 / 4627), algorithmId == 1 and possessionProven are all
///    enforced.
///  - delay and expiry use block.number only. BLOCKHASH is never used
///    (it returns 0 on Diana).
///  - request existence is the sequential id range (audit, 29 Nov 2026):
///    the old zero-field heuristic misfired for a request whose secretId
///    and requester were both zero. secretId == 0 and requester == 0 are
///    now also rejected at creation as defence in depth.
///  - B4 (Part B, 29 Nov 2026): signatures are verified over the QoreX
///    signArbitrary prefixed bytes, "qorechain-msg-v1|qorechain-diana|" +
///    message. QoreX signs ONLY the prefixed bytes, so a vault that
///    verified the raw message could never accept a QoreX signature.
///    approveMessage / vetoMessage / resealMessage still return the DATA
///    (what the page hands to signArbitrary); approveSignedMessage etc.
///    return the exact bytes pqcVerify checks. Raw-message signatures
///    (the old CLI format) no longer verify — this is a MESSAGE-FORMAT
///    CHANGE and needs a redeploy; the deployed vault (7,950 B) still
///    verifies raw messages until then.
///  - B4 member cards: registerCard stores a member's ML-KEM-1024 public
///    key HASH (keccak256 of the 1,568-byte key; the key itself never goes
///    on chain), bound to the member's PQ identity by its own ML-DSA-87
///    signature over the prefixed card message, checked with pqcVerify +
///    PoP. Re-registration replaces the card (KEM rotation).
/// @dev Precompile addresses are lowercase literals, as required on Diana.
interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool valid);
    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}

contract LockstepVault {
    IQorePQC private constant PQC_VERIFY =
        IQorePQC(0x0000000000000000000000000000000000000a01);
    IQorePQC private constant PQC_STATUS =
        IQorePQC(0x0000000000000000000000000000000000000a02);

    uint256 public constant MLDSA87_PUBKEY_LEN = 2592;
    uint256 public constant MLDSA87_SIG_LEN = 4627;
    uint8 public constant MLDSA87_ALGORITHM_ID = 1;
    uint256 public constant MAX_MEMBERS = 16;
    uint256 public constant MAX_DELAY_BLOCKS = 17280;
    uint256 public constant MAX_EXPIRY_BLOCKS = 17280;

    enum RequestStatus {
        PENDING, // collecting approvals
        DELAY, // k approvals reached; veto window open until releaseBlock
        RELEASED,
        VETOED // terminal for this request only; the secret stays usable
    }

    struct Secret {
        address[] members; // members[i] owns shareCommits[i]; order is fixed
        uint8 k;
        uint16 delayBlocks;
        bytes32[] shareCommits;
        bytes32 ciphertextHash;
        bool exists;
    }

    struct Request {
        bytes32 secretId;
        address requester;
        bytes32 reasonHash;
        uint256 expiryBlock;
        uint256 approvalBitmap;
        uint256 approvalCount;
        uint256 resealBitmap;
        uint256 resealCount;
        uint256 releaseBlock; // 0 until DELAY
        RequestStatus status;
    }

    /// @notice A member's recipient card (B4): the hash of the member's
    /// page-generated ML-KEM-1024 public key, bound to the member's PQ
    /// identity by its own ML-DSA-87 signature. The KEM key itself (1,568
    /// bytes) never goes on chain — only keccak256 of it.
    struct MemberCard {
        bytes32 kemPubkeyHash;
        uint256 registeredAt; // block.number of the latest registration
        bool exists;
    }

    uint256 public nextRequestId;
    mapping(bytes32 => Secret) public secrets;
    mapping(uint256 => Request) public requests;
    mapping(address => MemberCard) public cards;

    event SecretCreated(
        bytes32 indexed secretId, address indexed creator, uint8 k, uint8 n, uint16 delayBlocks, bytes32 ciphertextHash
    );
    event RequestOpened(
        uint256 indexed requestId, bytes32 indexed secretId, address indexed requester, uint256 expiryBlock
    );
    event Approved(uint256 indexed requestId, uint8 indexed memberIdx, uint256 approvalCount);
    event DelayStarted(uint256 indexed requestId, uint256 releaseBlock);
    event Vetoed(uint256 indexed requestId, uint8 indexed memberIdx);
    event ResealCommitted(uint256 indexed requestId, uint8 indexed memberIdx, bytes32 envelopeHash);
    event Released(uint256 indexed requestId, address indexed requester);
    event CardRegistered(address indexed member, bytes32 indexed kemPubkeyHash, uint256 registeredAt);

    error InvalidSecretId();
    error InvalidRequester();
    error InvalidMembers();
    error InvalidThreshold();
    error InvalidDelay();
    error InvalidShareCommits();
    error InvalidCiphertextHash();
    error SecretExists();
    error SecretNotFound();
    error RequestNotFound();
    error InvalidExpiry();
    error RequestExpired();
    error WrongState(RequestStatus expected, RequestStatus actual);
    error AlreadyApproved();
    error AlreadyResealed();
    error NotApprover();
    error TooEarly(uint256 releaseBlock);
    error NotEnoughReseals(uint256 have, uint256 need);
    error BadSignatureLength(uint256 len);
    error KeyNotRegistered(address member);
    error WrongAlgorithm(uint8 algorithmId);
    error BadPublicKeyLength(uint256 len);
    error PossessionNotProven(address member);
    error PrecompileFailed();
    error PrecompileBadReturn();
    error SignatureInvalid();
    error InvalidKemPubkeyHash();

    // ---- message builders (single source of truth; the CLI signs these) ----
    // Canonical encoding (B-HIGH-2, fixed):
    //   "<prefix>|<evm chainId decimal>|<vault 40-char lowercase hex, no 0x>|"
    //   "<secretId 64-char lowercase hex>|<requestId decimal>|"
    //   "<requester 40-char lowercase hex, no 0x>|<expiryBlock decimal>"
    // Reseal: "<prefix>|<chainId>|<vault>|<secretId>|<requestId>|<memberIdx decimal>|<envelopeHash 64-char lowercase hex>"
    // Card: "lockstep-card-v1|<chainId>|<vault>|<member>|<kemPubkeyHash 64-char lowercase hex>"
    // chainId is the EVM chain id (block.chainid; 9800 on Diana), NOT the
    // Cosmos chain id string. All hex is lowercase. Fields are joined by a
    // single ASCII "|" (0x7c), no trailing separator.
    //
    // B4: what pqcVerify checks is the QoreX signArbitrary form —
    // "qorechain-msg-v1|qorechain-diana|" + the data above. The *Message
    // builders return the DATA (what a page hands to signArbitrary);
    // the *SignedMessage builders return the exact bytes the vault
    // verifies. Signers MUST sign the SignedMessage bytes (or, via QoreX,
    // hand the data to signArbitrary, which applies the prefix itself).

    /// @notice The exact bytes QoreX signArbitrary signs: the ADR-36-style
    /// prefix the extension applies, concatenated with the caller's data.
    function signedMessage(bytes calldata message) public pure returns (bytes memory) {
        return abi.encodePacked("qorechain-msg-v1|qorechain-diana|", message);
    }

    function _prefixed(bytes memory message) internal pure returns (bytes memory) {
        return abi.encodePacked("qorechain-msg-v1|qorechain-diana|", message);
    }

    function approveMessage(uint256 requestId) public view returns (bytes memory) {
        Request storage r = requests[requestId];
        return abi.encodePacked(
            "lockstep-approve-v1|",
            _decimal(block.chainid),
            "|",
            _hexAddress(address(this)),
            "|",
            _hexBytes32(r.secretId),
            "|",
            _decimal(requestId),
            "|",
            _hexAddress(r.requester),
            "|",
            _decimal(r.expiryBlock)
        );
    }

    function vetoMessage(uint256 requestId) public view returns (bytes memory) {
        Request storage r = requests[requestId];
        return abi.encodePacked(
            "lockstep-veto-v1|",
            _decimal(block.chainid),
            "|",
            _hexAddress(address(this)),
            "|",
            _hexBytes32(r.secretId),
            "|",
            _decimal(requestId),
            "|",
            _hexAddress(r.requester),
            "|",
            _decimal(r.expiryBlock)
        );
    }

    function resealMessage(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash)
        public
        view
        returns (bytes memory)
    {
        Request storage r = requests[requestId];
        return abi.encodePacked(
            "lockstep-reseal-v1|",
            _decimal(block.chainid),
            "|",
            _hexAddress(address(this)),
            "|",
            _hexBytes32(r.secretId),
            "|",
            _decimal(requestId),
            "|",
            _decimal(memberIdx),
            "|",
            _hexBytes32(envelopeHash)
        );
    }

    /// @notice The card data: binds (member, KEM public key hash) to this vault.
    function cardMessage(address member, bytes32 kemPubkeyHash) public view returns (bytes memory) {
        return abi.encodePacked(
            "lockstep-card-v1|",
            _decimal(block.chainid),
            "|",
            _hexAddress(address(this)),
            "|",
            _hexAddress(member),
            "|",
            _hexBytes32(kemPubkeyHash)
        );
    }

    /// @notice The exact bytes pqcVerify checks for each signed action.
    function approveSignedMessage(uint256 requestId) public view returns (bytes memory) {
        return _prefixed(approveMessage(requestId));
    }

    function vetoSignedMessage(uint256 requestId) public view returns (bytes memory) {
        return _prefixed(vetoMessage(requestId));
    }

    function resealSignedMessage(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash)
        public
        view
        returns (bytes memory)
    {
        return _prefixed(resealMessage(requestId, memberIdx, envelopeHash));
    }

    function cardSignedMessage(address member, bytes32 kemPubkeyHash) public view returns (bytes memory) {
        return _prefixed(cardMessage(member, kemPubkeyHash));
    }

    // ---- member cards (B4) ----

    /// @notice Store (or replace) a member's recipient card. Anyone may
    /// relay the call, but the signature must be the MEMBER's own ML-DSA-87
    /// signature over the prefixed card message, with PoP proven — a
    /// relayer can censor, never forge. QoreX refuses KEM registration
    /// from sites, so the card is how a page-made KEM key is bound to the
    /// member's PQ wallet with the wallet's own signature.
    /// @dev No vault-membership check: a card binds a KEM key to a PQ
    /// identity; which secrets that identity belongs to is per-secret.
    function registerCard(address member, bytes32 kemPubkeyHash, bytes calldata sig) external {
        if (member == address(0)) revert InvalidMembers();
        if (kemPubkeyHash == bytes32(0)) revert InvalidKemPubkeyHash();
        _verifyMemberSignature(member, sig, cardMessage(member, kemPubkeyHash));
        MemberCard storage c = cards[member];
        c.kemPubkeyHash = kemPubkeyHash;
        c.registeredAt = block.number;
        c.exists = true;
        emit CardRegistered(member, kemPubkeyHash, block.number);
    }

    function getCard(address member)
        external
        view
        returns (bytes32 kemPubkeyHash, uint256 registeredAt, bool exists)
    {
        MemberCard storage c = cards[member];
        return (c.kemPubkeyHash, c.registeredAt, c.exists);
    }

    // ---- secret lifecycle ----

    function createSecret(
        bytes32 secretId,
        address[] calldata members,
        uint8 k,
        uint16 delayBlocks,
        bytes32[] calldata shareCommits,
        bytes32 ciphertextHash
    ) external {
        if (secretId == bytes32(0)) revert InvalidSecretId();
        if (secrets[secretId].exists) revert SecretExists();
        if (members.length == 0 || members.length > MAX_MEMBERS) revert InvalidMembers();
        if (members.length != shareCommits.length) revert InvalidShareCommits();
        if (k == 0 || k > members.length) revert InvalidThreshold();
        if (delayBlocks == 0 || delayBlocks > MAX_DELAY_BLOCKS) revert InvalidDelay();
        if (ciphertextHash == bytes32(0)) revert InvalidCiphertextHash();
        for (uint256 i = 0; i < members.length; i++) {
            if (members[i] == address(0)) revert InvalidMembers();
            for (uint256 j = i + 1; j < members.length; j++) {
                if (members[i] == members[j]) revert InvalidMembers();
            }
        }
        Secret storage s = secrets[secretId];
        s.k = k;
        s.delayBlocks = delayBlocks;
        s.ciphertextHash = ciphertextHash;
        s.exists = true;
        for (uint256 i = 0; i < members.length; i++) {
            s.members.push(members[i]);
            s.shareCommits.push(shareCommits[i]);
        }
        emit SecretCreated(secretId, msg.sender, k, uint8(members.length), delayBlocks, ciphertextHash);
    }

    function request(bytes32 secretId, address requester, bytes32 reasonHash, uint256 expiryBlock)
        external
        returns (uint256 requestId)
    {
        Secret storage s = secrets[secretId];
        if (!s.exists) revert SecretNotFound();
        if (requester == address(0)) revert InvalidRequester();
        // The request lifetime must cover the delay, so a release is always
        // reachable inside it; and it is bounded by the EVM window max.
        if (
            expiryBlock <= block.number + s.delayBlocks
                || expiryBlock > block.number + MAX_EXPIRY_BLOCKS
        ) revert InvalidExpiry();
        requestId = nextRequestId++;
        Request storage r = requests[requestId];
        r.secretId = secretId;
        r.requester = requester;
        r.reasonHash = reasonHash;
        r.expiryBlock = expiryBlock;
        r.status = RequestStatus.PENDING;
        emit RequestOpened(requestId, secretId, requester, expiryBlock);
    }

    // ---- approvals / veto / reseal / release ----

    function approve(uint256 requestId, uint8 memberIdx, bytes calldata sig) external {
        Request storage r = _liveRequest(requestId);
        if (r.status != RequestStatus.PENDING) revert WrongState(RequestStatus.PENDING, r.status);
        Secret storage s = secrets[r.secretId];
        if (memberIdx >= s.members.length) revert InvalidMembers();
        uint256 bit = 1 << memberIdx;
        if (r.approvalBitmap & bit != 0) revert AlreadyApproved();
        _verifyMemberSignature(s.members[memberIdx], sig, approveMessage(requestId));
        // Checks-effects-interactions: state first, no external calls after.
        r.approvalBitmap |= bit;
        r.approvalCount += 1;
        emit Approved(requestId, memberIdx, r.approvalCount);
        if (r.approvalCount == s.k) {
            r.status = RequestStatus.DELAY;
            r.releaseBlock = block.number + s.delayBlocks;
            emit DelayStarted(requestId, r.releaseBlock);
        }
    }

    /// @notice A veto ends THIS request only. The secret stays usable and a
    /// new request may be opened. A veto is not withdrawable.
    /// @dev Why unilateral: a veto is the emergency brake on one release
    /// attempt. Requiring k members to veto would defeat it — the k
    /// approvers already approved. The cost is stated openly: one member
    /// can block any single attempt, but never the secret itself.
    function veto(uint256 requestId, uint8 memberIdx, bytes calldata sig) external {
        Request storage r = _liveRequest(requestId);
        if (r.status != RequestStatus.DELAY) revert WrongState(RequestStatus.DELAY, r.status);
        Secret storage s = secrets[r.secretId];
        if (memberIdx >= s.members.length) revert InvalidMembers();
        _verifyMemberSignature(s.members[memberIdx], sig, vetoMessage(requestId));
        r.status = RequestStatus.VETOED;
        emit Vetoed(requestId, memberIdx);
    }

    /// @notice Commit the hash of the envelope re-sealed to the requester's
    /// KEM key. Signed by the resealing member (B-CRIT-2) so nobody can
    /// poison another member's slot; first-write-wins per memberIdx.
    /// Only members who approved this request may reseal their own share.
    /// The requester must check off chain that keccak(envelope) ==
    /// envelopeHash and that the envelope is addressed to its own KEM key
    /// before decrypting.
    function resealCommit(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash, bytes calldata sig)
        external
    {
        Request storage r = _liveRequest(requestId);
        if (r.status != RequestStatus.DELAY) revert WrongState(RequestStatus.DELAY, r.status);
        Secret storage s = secrets[r.secretId];
        if (memberIdx >= s.members.length) revert InvalidMembers();
        uint256 bit = 1 << memberIdx;
        if (r.approvalBitmap & bit == 0) revert NotApprover();
        if (r.resealBitmap & bit != 0) revert AlreadyResealed();
        _verifyMemberSignature(s.members[memberIdx], sig, resealMessage(requestId, memberIdx, envelopeHash));
        r.resealBitmap |= bit;
        r.resealCount += 1;
        emit ResealCommitted(requestId, memberIdx, envelopeHash);
    }

    /// @notice Release after the delay, once k re-sealed shares are committed.
    /// Anyone may call it; it only records that the release conditions held.
    function release(uint256 requestId) external {
        Request storage r = _liveRequest(requestId);
        if (r.status != RequestStatus.DELAY) revert WrongState(RequestStatus.DELAY, r.status);
        if (block.number < r.releaseBlock) revert TooEarly(r.releaseBlock);
        Secret storage s = secrets[r.secretId];
        if (r.resealCount < s.k) revert NotEnoughReseals(r.resealCount, s.k);
        r.status = RequestStatus.RELEASED;
        emit Released(requestId, r.requester);
    }

    // ---- views ----

    function getSecret(bytes32 secretId)
        external
        view
        returns (address[] memory members, uint8 k, uint16 delayBlocks, bytes32[] memory shareCommits, bytes32 ciphertextHash)
    {
        Secret storage s = secrets[secretId];
        if (!s.exists) revert SecretNotFound();
        return (s.members, s.k, s.delayBlocks, s.shareCommits, s.ciphertextHash);
    }

    function getRequest(uint256 requestId)
        external
        view
        returns (
            bytes32 secretId,
            address requester,
            uint256 expiryBlock,
            uint256 approvalCount,
            uint256 resealCount,
            uint256 releaseBlock,
            RequestStatus status
        )
    {
        Request storage r = requests[requestId];
        // Request ids are sequential from 0 and never deleted, so the id
        // range itself is the existence check. (A zero-field heuristic
        // would misfire for a request whose secretId and requester are
        // both zero — those values are now rejected at creation, but the
        // range check is exact regardless.)
        if (requestId >= nextRequestId) revert RequestNotFound();
        return (r.secretId, r.requester, r.expiryBlock, r.approvalCount, r.resealCount, r.releaseBlock, r.status);
    }

    function hasApproved(uint256 requestId, uint8 memberIdx) external view returns (bool) {
        return requests[requestId].approvalBitmap & (1 << memberIdx) != 0;
    }

    function hasResealed(uint256 requestId, uint8 memberIdx) external view returns (bool) {
        return requests[requestId].resealBitmap & (1 << memberIdx) != 0;
    }

    // ---- internals ----

    function _liveRequest(uint256 requestId) internal view returns (Request storage r) {
        r = requests[requestId];
        // Exact existence check: ids are sequential from 0, never deleted.
        if (requestId >= nextRequestId) revert RequestNotFound();
        if (block.number > r.expiryBlock) revert RequestExpired();
    }

    /// @dev Resolves the member's key from the chain (pqcKeyStatus) and
    /// verifies the ML-DSA-87 signature (pqcVerify). Lengths, algorithm and
    /// proof of possession are all enforced before the verify call.
    /// B4: the verified bytes are the QoreX signArbitrary form —
    /// "qorechain-msg-v1|qorechain-diana|" + message — because that is
    /// what QoreX actually signs. A signature over the raw message does
    /// NOT verify here.
    function _verifyMemberSignature(address member, bytes calldata sig, bytes memory message)
        internal
        view
    {
        if (sig.length != MLDSA87_SIG_LEN) revert BadSignatureLength(sig.length);
        // pqcKeyStatus via low-level staticcall with explicit return checks
        // (B-MED-1): a missing/inactive precompile returns empty data and
        // must revert, never silently pass.
        (bool ok, bytes memory ret) = address(PQC_STATUS).staticcall(
            abi.encodeWithSignature("pqcKeyStatus(address)", member)
        );
        if (!ok || ret.length < 128) revert PrecompileBadReturn();
        (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven) =
            abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered) revert KeyNotRegistered(member);
        if (algorithmId != MLDSA87_ALGORITHM_ID) revert WrongAlgorithm(algorithmId);
        if (pubkey.length != MLDSA87_PUBKEY_LEN) revert BadPublicKeyLength(pubkey.length);
        if (!possessionProven) revert PossessionNotProven(member);
        bytes memory signed = _prefixed(message);
        (ok, ret) = address(PQC_VERIFY).staticcall(
            abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, sig, signed)
        );
        if (!ok || ret.length != 32) revert PrecompileBadReturn();
        if (!abi.decode(ret, (bool))) revert SignatureInvalid();
    }

    function _decimal(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        uint256 x = v;
        while (x != 0) {
            len++;
            x /= 10;
        }
        bytes memory b = new bytes(len);
        while (v != 0) {
            len--;
            b[len] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
        return string(b);
    }

    function _hexAddress(address a) internal pure returns (string memory) {
        return _hexBytes(bytes20(a), 20);
    }

    function _hexBytes32(bytes32 v) internal pure returns (string memory) {
        return _hexBytes(v, 32);
    }

    function _hexBytes(bytes32 v, uint256 n) internal pure returns (string memory) {
        bytes memory b = new bytes(n * 2);
        bytes memory alphabet = "0123456789abcdef";
        for (uint256 i = 0; i < n; i++) {
            uint8 byteVal = uint8(v[i]);
            b[i * 2] = alphabet[byteVal >> 4];
            b[i * 2 + 1] = alphabet[byteVal & 0x0f];
        }
        return string(b);
    }
}

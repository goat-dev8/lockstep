// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../LockstepVault.sol";
import "./MockPQC.sol";

/// @notice Every signature in these tests is a REAL ML-DSA-87 signature:
/// the test asks node (qorechain pqc 0.2.3, mldsa87) to sign the exact
/// message bytes the vault builds, via vm.ffi. The mock precompile only
/// accepts triples the test registered after that real signing — it does
/// not verify ML-DSA itself. Live Diana tests are the real verification.
contract LockstepVaultTest is Test {
    LockstepVault vault;
    MockPQC mock;

    address constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address constant PQC_STATUS = 0x0000000000000000000000000000000000000a02;

    address m0 = 0x1111111111111111111111111111111111111111;
    address m1 = 0x2222222222222222222222222222222222222222;
    address m2 = 0x3333333333333333333333333333333333333333;
    address requester = 0x4444444444444444444444444444444444444444;

    bytes32 secretId = keccak256("lockstep-test-secret");
    uint8 constant K = 2;
    uint16 constant DELAY = 10;

    // Relative to the foundry project root (lockstep/contracts/); never an
    // absolute machine path, so `forge test` works for judges and in CI.
    string constant NPM = "../probes/npm";

    function setUp() public {
        vault = new LockstepVault();
        mock = new MockPQC();
        vm.etch(PQC_VERIFY, address(mock).code);
        vm.etch(PQC_STATUS, address(mock).code);
        // Register the three members' real ML-DSA-87 keys (PoP-proven).
        for (uint8 i = 0; i < 3; i++) {
            MockPQC(PQC_STATUS).setKey(_member(i), _pk(i), 1, true);
        }
        address[] memory members = new address[](3);
        members[0] = m0;
        members[1] = m1;
        members[2] = m2;
        bytes32[] memory commits = new bytes32[](3);
        commits[0] = keccak256("share-0");
        commits[1] = keccak256("share-1");
        commits[2] = keccak256("share-2");
        vault.createSecret(secretId, members, K, DELAY, commits, keccak256("ciphertext"));
    }

    function _member(uint8 i) internal view returns (address) {
        if (i == 0) return m0;
        if (i == 1) return m1;
        return m2;
    }

    function _pk(uint8 i) internal returns (bytes memory) {
        // Note: vm.ffi auto-decodes hex-looking stdout, so `out` is already
        // the raw 2592-byte public key, not the 5184-char hex string.
        string[] memory cmds = new string[](3);
        cmds[0] = "node";
        cmds[1] = string.concat(NPM, "/pk.mjs");
        cmds[2] = vm.toString(i);
        return vm.ffi(cmds);
    }

    /// @dev Signs `message` with member i's real ML-DSA-87 key (node).
    /// B4: the vault verifies the QoreX signArbitrary form, so the test
    /// signs prefix+message and registers the triple with the prefixed
    /// bytes — exactly what QoreX would produce for this data.
    function _sign(uint8 i, bytes memory message) internal returns (bytes memory) {
        // vm.ffi auto-decodes the hex stdout into the raw 4627-byte sig.
        string[] memory cmds = new string[](4);
        cmds[0] = "node";
        cmds[1] = string.concat(NPM, "/sign.mjs");
        cmds[2] = vm.toString(i);
        cmds[3] = _bytesToHex(message);
        return vm.ffi(cmds);
    }

    function _prefixed(bytes memory message) internal pure returns (bytes memory) {
        return abi.encodePacked("qorechain-msg-v1|qorechain-diana|", message);
    }

    /// @dev Signs the PREFIXED bytes (what the vault verifies) and
    /// registers that triple with the mock.
    function _allow(uint8 signer, bytes memory message) internal returns (bytes memory sig) {
        bytes memory signed = _prefixed(message);
        sig = _sign(signer, signed);
        MockPQC(PQC_VERIFY).allowTriple(_pk(signer), sig, signed);
    }

    /// @dev Registers a triple for the RAW (unprefixed) message only — the
    /// vault must NOT accept it, since it verifies prefixed bytes.
    function _allowRaw(uint8 signer, bytes memory message) internal returns (bytes memory sig) {
        sig = _sign(signer, message);
        MockPQC(PQC_VERIFY).allowTriple(_pk(signer), sig, message);
    }

    function _openRequest() internal returns (uint256 requestId) {
        requestId = vault.request(secretId, requester, keccak256("reason"), block.number + 100);
    }

    function _approve(uint256 requestId, uint8 memberIdx) internal {
        bytes memory msgB = vault.approveMessage(requestId);
        bytes memory sig = _allow(memberIdx, msgB);
        vault.approve(requestId, memberIdx, sig);
    }

    function _veto(uint256 requestId, uint8 memberIdx) internal {
        bytes memory msgB = vault.vetoMessage(requestId);
        bytes memory sig = _allow(memberIdx, msgB);
        vault.veto(requestId, memberIdx, sig);
    }

    function _reseal(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash) internal {
        bytes memory msgB = vault.resealMessage(requestId, memberIdx, envelopeHash);
        bytes memory sig = _allow(memberIdx, msgB);
        vault.resealCommit(requestId, memberIdx, envelopeHash, sig);
    }

    function _registerCard(uint8 signer, address member, bytes32 kemHash) internal {
        bytes memory msgB = vault.cardMessage(member, kemHash);
        bytes memory sig = _allow(signer, msgB);
        vault.registerCard(member, kemHash, sig);
    }

    // ---- B4: member cards (registerCard) ----

    function test_RegisterCard_HappyPath() public {
        bytes32 kemHash = keccak256("kem-pubkey-member-0");
        _registerCard(0, m0, kemHash);
        (bytes32 stored, uint256 at, bool exists) = vault.getCard(m0);
        assertEq(stored, kemHash);
        assertEq(at, block.number);
        assertTrue(exists);
        // Another member has no card.
        (,, bool exists1) = vault.getCard(m1);
        assertFalse(exists1);
    }

    function test_RegisterCard_WrongKeyReverts() public {
        // Member 0's real signature, submitted as member 1's card.
        bytes memory msgB = vault.cardMessage(m1, keccak256("kem-1"));
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.registerCard(m1, keccak256("kem-1"), sig);
    }

    function test_RegisterCard_PopLessKeyReverts() public {
        MockPQC(PQC_STATUS).setKey(m1, _pk(1), 1, false);
        bytes memory msgB = vault.cardMessage(m1, keccak256("kem-1"));
        bytes memory sig = _allow(1, msgB);
        vm.expectRevert();
        vault.registerCard(m1, keccak256("kem-1"), sig);
    }

    function test_RegisterCard_UnregisteredKeyReverts() public {
        MockPQC(PQC_STATUS).clearKey(m1);
        bytes memory msgB = vault.cardMessage(m1, keccak256("kem-1"));
        bytes memory sig = _allow(1, msgB);
        vm.expectRevert();
        vault.registerCard(m1, keccak256("kem-1"), sig);
    }

    function test_RegisterCard_ZeroHashReverts() public {
        bytes memory msgB = vault.cardMessage(m0, bytes32(0));
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.registerCard(m0, bytes32(0), sig);
    }

    function test_RegisterCard_ZeroMemberReverts() public {
        bytes memory msgB = vault.cardMessage(address(0), keccak256("kem"));
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.registerCard(address(0), keccak256("kem"), sig);
    }

    function test_RegisterCard_UpdateReplaces_Rotation() public {
        bytes32 first = keccak256("kem-first");
        bytes32 second = keccak256("kem-rotated");
        _registerCard(0, m0, first);
        vm.roll(block.number + 5);
        _registerCard(0, m0, second);
        (bytes32 stored, uint256 at, bool exists) = vault.getCard(m0);
        assertEq(stored, second);
        assertEq(at, block.number);
        assertTrue(exists);
    }

    function test_RegisterCard_RawMessageSignatureReverts() public {
        // A signature over the RAW card message (the pre-B4 format) must
        // NOT verify: the vault checks prefix+message.
        bytes memory msgB = vault.cardMessage(m0, keccak256("kem-0"));
        bytes memory sig = _allowRaw(0, msgB);
        vm.expectRevert();
        vault.registerCard(m0, keccak256("kem-0"), sig);
    }

    // ---- B4: prefixed verification — old raw signatures no longer verify ----

    function test_Approve_RawMessageSignatureReverts() public {
        uint256 req = _openRequest();
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allowRaw(0, msgB);
        vm.expectRevert();
        vault.approve(req, 0, sig);
    }

    function test_Veto_RawMessageSignatureReverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        _approve(req, 1);
        bytes memory msgB = vault.vetoMessage(req);
        bytes memory sig = _allowRaw(2, msgB);
        vm.expectRevert();
        vault.veto(req, 2, sig);
    }

    function test_SignedMessageBuilders_MatchPrefixPlusData() public {
        uint256 req = _openRequest();
        assertEq(vault.approveSignedMessage(req), _prefixed(vault.approveMessage(req)));
        assertEq(vault.vetoSignedMessage(req), _prefixed(vault.vetoMessage(req)));
        assertEq(
            vault.resealSignedMessage(req, 0, keccak256("e0")),
            _prefixed(vault.resealMessage(req, 0, keccak256("e0")))
        );
        assertEq(
            vault.cardSignedMessage(m0, keccak256("kem-0")),
            _prefixed(vault.cardMessage(m0, keccak256("kem-0")))
        );
        assertEq(vault.signedMessage(bytes("abc")), _prefixed(bytes("abc")));
    }

    // ---- happy path + veto semantics ----

    function test_HappyPath_ReleaseAfterDelayAndReseals() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        _approve(req, 1);
        (,,,,, uint256 releaseBlock, LockstepVault.RequestStatus st) = vault.getRequest(req);
        assertEq(uint8(st), uint8(LockstepVault.RequestStatus.DELAY));
        assertEq(releaseBlock, block.number + DELAY);
        // Too early + not enough reseals both revert.
        vm.expectRevert();
        vault.release(req);
        _reseal(req, 0, keccak256("envelope-0"));
        vm.expectRevert();
        vault.release(req);
        _reseal(req, 1, keccak256("envelope-1"));
        vm.roll(block.number + DELAY);
        vault.release(req);
        (,,,,,, st) = vault.getRequest(req);
        assertEq(uint8(st), uint8(LockstepVault.RequestStatus.RELEASED));
    }

    function test_VetoInDelayBlocksRelease_NewRequestStillWorks() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        _approve(req, 1);
        _veto(req, 2);
        (,,,,,, LockstepVault.RequestStatus st) = vault.getRequest(req);
        assertEq(uint8(st), uint8(LockstepVault.RequestStatus.VETOED));
        vm.roll(block.number + DELAY);
        vm.expectRevert();
        vault.release(req);
        // The secret survives: a new request opens and releases fine.
        uint256 req2 = _openRequest();
        _approve(req2, 0);
        _approve(req2, 2);
        _reseal(req2, 0, keccak256("env-a"));
        _reseal(req2, 2, keccak256("env-b"));
        vm.roll(block.number + DELAY);
        vault.release(req2);
        (,,,,,, st) = vault.getRequest(req2);
        assertEq(uint8(st), uint8(LockstepVault.RequestStatus.RELEASED));
    }

    // ---- attack tests ----

    function test_NonMemberApprovalReverts() public {
        uint256 req = _openRequest();
        // memberIdx out of range.
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.approve(req, 3, sig);
    }

    function test_WrongKeySignatureReverts() public {
        uint256 req = _openRequest();
        // Member 0's real signature, submitted as member 1: the vault
        // verifies against member 1's registered key, so it must fail.
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.approve(req, 1, sig);
    }

    function test_DuplicateApprovalReverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.approve(req, 0, sig);
    }

    function test_ReleaseWithKMinus1Reverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        (,,,,,, LockstepVault.RequestStatus st) = vault.getRequest(req);
        assertEq(uint8(st), uint8(LockstepVault.RequestStatus.PENDING));
        vm.expectRevert();
        vault.release(req);
    }

    function test_VetoAfterReleaseReverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        _approve(req, 1);
        _reseal(req, 0, keccak256("e0"));
        _reseal(req, 1, keccak256("e1"));
        vm.roll(block.number + DELAY);
        vault.release(req);
        bytes memory msgB = vault.vetoMessage(req);
        bytes memory sig = _allow(2, msgB);
        vm.expectRevert();
        vault.veto(req, 2, sig);
    }

    function test_VetoInPendingReverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        bytes memory msgB = vault.vetoMessage(req);
        bytes memory sig = _allow(1, msgB);
        vm.expectRevert();
        vault.veto(req, 1, sig);
    }

    function test_ExpiredRequestReverts() public {
        uint256 req = _openRequest();
        vm.roll(block.number + 101); // past expiryBlock
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.approve(req, 0, sig);
    }

    function test_PopLessKeyReverts() public {
        // Member 1's key registered WITHOUT proof of possession.
        MockPQC(PQC_STATUS).setKey(m1, _pk(1), 1, false);
        uint256 req = _openRequest();
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allow(1, msgB);
        vm.expectRevert();
        vault.approve(req, 1, sig);
    }

    function test_UnregisteredKeyReverts() public {
        MockPQC(PQC_STATUS).clearKey(m1);
        uint256 req = _openRequest();
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allow(1, msgB);
        vm.expectRevert();
        vault.approve(req, 1, sig);
    }

    function test_ResealByNonApproverReverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        _approve(req, 1);
        // Member 2 never approved, so it may not reseal.
        bytes memory msgB = vault.resealMessage(req, 2, keccak256("e2"));
        bytes memory sig = _allow(2, msgB);
        vm.expectRevert();
        vault.resealCommit(req, 2, keccak256("e2"), sig);
    }

    function test_ResealWithForgedSignatureReverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        _approve(req, 1);
        // Member 0's signature over member 1's reseal message.
        bytes memory msgB = vault.resealMessage(req, 1, keccak256("e1"));
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.resealCommit(req, 1, keccak256("e1"), sig);
    }

    function test_ResealTwiceReverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        _approve(req, 1);
        _reseal(req, 0, keccak256("e0"));
        bytes memory msgB = vault.resealMessage(req, 0, keccak256("e0-other"));
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.resealCommit(req, 0, keccak256("e0-other"), sig);
    }

    function test_ApproveAfterDelayReverts() public {
        uint256 req = _openRequest();
        _approve(req, 0);
        _approve(req, 1);
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allow(2, msgB);
        vm.expectRevert();
        vault.approve(req, 2, sig);
    }

    function test_BadSignatureLengthReverts() public {
        uint256 req = _openRequest();
        bytes memory shortSig = new bytes(100);
        vm.expectRevert();
        vault.approve(req, 0, shortSig);
    }

    function test_PrecompileEmptyReturnReverts() public {
        MockPQC(PQC_STATUS).setCorruptKeyStatus(true);
        uint256 req = _openRequest();
        bytes memory msgB = vault.approveMessage(req);
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.approve(req, 0, sig);
    }

    // ---- validation tests ----

    function test_CreateSecretValidation() public {
        address[] memory members = new address[](3);
        members[0] = m0;
        members[1] = m1;
        members[2] = m2;
        bytes32[] memory commits = new bytes32[](3);
        commits[0] = keccak256("s0");
        commits[1] = keccak256("s1");
        commits[2] = keccak256("s2");
        // Duplicate secretId.
        vm.expectRevert();
        vault.createSecret(secretId, members, K, DELAY, commits, keccak256("c"));
        // k > n.
        vm.expectRevert();
        vault.createSecret(keccak256("x1"), members, 4, DELAY, commits, keccak256("c"));
        // k == 0.
        vm.expectRevert();
        vault.createSecret(keccak256("x2"), members, 0, DELAY, commits, keccak256("c"));
        // delay 0.
        vm.expectRevert();
        vault.createSecret(keccak256("x3"), members, K, 0, commits, keccak256("c"));
        // shareCommits length mismatch.
        bytes32[] memory shortCommits = new bytes32[](2);
        vm.expectRevert();
        vault.createSecret(keccak256("x4"), members, K, DELAY, shortCommits, keccak256("c"));
        // Duplicate member.
        address[] memory dupMembers = new address[](3);
        dupMembers[0] = m0;
        dupMembers[1] = m0;
        dupMembers[2] = m2;
        vm.expectRevert();
        vault.createSecret(keccak256("x5"), dupMembers, K, DELAY, commits, keccak256("c"));
        // Zero member.
        address[] memory zeroMembers = new address[](3);
        zeroMembers[0] = m0;
        zeroMembers[1] = address(0);
        zeroMembers[2] = m2;
        vm.expectRevert();
        vault.createSecret(keccak256("x6"), zeroMembers, K, DELAY, commits, keccak256("c"));
        // Zero ciphertext hash.
        vm.expectRevert();
        vault.createSecret(keccak256("x7"), members, K, DELAY, commits, bytes32(0));
    }

    function test_RequestExpiryValidation() public {
        // Expiry must cover the delay: block.number + DELAY is too soon.
        vm.expectRevert();
        vault.request(secretId, requester, keccak256("r"), block.number + DELAY);
        // Expiry beyond the window max is too far.
        vm.expectRevert();
        vault.request(secretId, requester, keccak256("r"), block.number + 17281);
    }

    function test_RequestUnknownSecretReverts() public {
        vm.expectRevert();
        vault.request(keccak256("nope"), requester, keccak256("r"), block.number + 100);
    }

    // ---- audit fixes: existence check + zero-value guards ----

    function test_CreateSecretZeroIdReverts() public {
        address[] memory members = new address[](3);
        members[0] = m0;
        members[1] = m1;
        members[2] = m2;
        bytes32[] memory commits = new bytes32[](3);
        commits[0] = keccak256("s0");
        commits[1] = keccak256("s1");
        commits[2] = keccak256("s2");
        vm.expectRevert();
        vault.createSecret(bytes32(0), members, K, DELAY, commits, keccak256("c"));
    }

    function test_RequestZeroRequesterReverts() public {
        vm.expectRevert();
        vault.request(secretId, address(0), keccak256("r"), block.number + 100);
    }

    function test_ApproveNonexistentRequestReverts() public {
        // No request 999 exists: the sequential-id existence check must
        // revert before any signature verification runs.
        bytes memory msgB = vault.approveMessage(999);
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.approve(999, 0, sig);
    }

    function test_GetRequestNonexistentReverts() public {
        vm.expectRevert();
        vault.getRequest(999);
    }

    function test_ReleaseNonexistentRequestReverts() public {
        vm.expectRevert();
        vault.release(999);
    }

    function test_VetoNonexistentRequestReverts() public {
        bytes memory msgB = vault.vetoMessage(999);
        bytes memory sig = _allow(0, msgB);
        vm.expectRevert();
        vault.veto(999, 0, sig);
    }

    // ---- hex helpers ----

    function _hexToBytes(string memory s) internal pure returns (bytes memory) {
        bytes memory str = bytes(s);
        require(str.length % 2 == 0, "odd hex");
        bytes memory out = new bytes(str.length / 2);
        for (uint256 i = 0; i < out.length; i++) {
            out[i] = bytes1(_hexVal(uint8(str[i * 2])) * 16 + _hexVal(uint8(str[i * 2 + 1])));
        }
        return out;
    }

    function _hexVal(uint8 c) internal pure returns (uint8) {
        if (c >= 48 && c <= 57) return c - 48;
        if (c >= 97 && c <= 102) return c - 87;
        if (c >= 65 && c <= 70) return c - 55;
        revert("bad hex");
    }

    function _bytesToHex(bytes memory data) internal pure returns (string memory) {
        bytes memory alphabet = "0123456789abcdef";
        bytes memory out = new bytes(data.length * 2);
        for (uint256 i = 0; i < data.length; i++) {
            uint8 b = uint8(data[i]);
            out[i * 2] = alphabet[b >> 4];
            out[i * 2 + 1] = alphabet[b & 0x0f];
        }
        return string(out);
    }
}

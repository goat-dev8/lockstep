// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MockPQC — test-only stand-in for the QoreChain PQC precompiles.
/// @notice Foundry cannot run the native precompiles, so tests etch this
/// contract at 0x...0a01 and 0x...0a02. HONESTY: this mock does NOT verify
/// ML-DSA-87. `pqcVerify` returns true ONLY for (pk, sig, msg) triples the
/// test explicitly registered after producing `sig` with a REAL ML-DSA-87
/// signature (via node + qorechain pqc in the test's ffi call). A triple
/// that was never really signed is rejected. The live Diana tests are the
/// real verification of ML-DSA-87.
contract MockPQC {
    struct KeyInfo {
        bytes pubkey;
        uint8 algorithmId;
        bool possessionProven;
        bool registered;
    }

    mapping(address => KeyInfo) public keys;
    // keccak256(abi.encodePacked(pk, sig, msg)) of really-signed triples.
    mapping(bytes32 => bool) public allowedTriples;
    bool public corruptKeyStatus; // when true, pqcKeyStatus returns empty data

    function setKey(address member, bytes calldata pubkey, uint8 algorithmId, bool possessionProven) external {
        keys[member] = KeyInfo({pubkey: pubkey, algorithmId: algorithmId, possessionProven: possessionProven, registered: true});
    }

    function clearKey(address member) external {
        delete keys[member];
    }

    function allowTriple(bytes calldata pubkey, bytes calldata sig, bytes calldata message) external {
        allowedTriples[keccak256(abi.encodePacked(pubkey, sig, message))] = true;
    }

    function setCorruptKeyStatus(bool corrupt) external {
        corruptKeyStatus = corrupt;
    }

    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven)
    {
        require(!corruptKeyStatus, "mock: corrupt return");
        KeyInfo storage k = keys[account];
        return (k.registered, k.algorithmId, k.pubkey, k.possessionProven);
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool valid)
    {
        return allowedTriples[keccak256(abi.encodePacked(pubkey, signature, message))];
    }
}

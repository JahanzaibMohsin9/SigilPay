// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SafetyBase} from "./SigilPaySafety.t.sol";
import {SigilVault} from "../src/SigilVault.sol";
import {SigilPassSBT} from "../src/SigilPassSBT.sol";

/// @dev What the second version adds: bills in any order, partial batches, voucher recovery,
///      a different amount for each person, and launches that keep their campaign number.
contract SigilPayV2Test is SafetyBase {
    uint64 internal constant ANY = type(uint64).max;
    bytes internal pk;
    bytes internal paper;

    function setUp() public override {
        super.setUp();
        pk = _makeMlPk("V2_USER");
        paper = _makeSlhPk("V2_PAPER");
    }

    function _loose(bytes memory key, bytes32 vid, uint256 amount, bytes32 billId)
        internal
        view
        returns (SigilVault.RedeemRequest memory)
    {
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _signMl(key, vault.redeemDigest(vid, grocer, amount, billId, ANY, deadline));
        return SigilVault.RedeemRequest(vid, grocer, amount, billId, ANY, deadline, key, sig);
    }

    /// @dev Turns on a paper backup and uses it to replace `oldPk` with `newPk`.
    function _replaceKey(bytes memory oldPk, bytes memory newPk) internal {
        uint256 tokenId = sbt.tokenOfKeyHash(keccak256(oldPk));
        if (sbt.recoveryHashOf(tokenId) == 0) {
            bytes32 set = sbt.setRecoveryKeyDigest(tokenId, keccak256(paper), sbt.passNonce(tokenId));
            sbt.setRecoveryKey(keccak256(paper), oldPk, _signMl(oldPk, set));
        }
        bytes32 digest = sbt.rotateKeyDigest(tokenId, keccak256(newPk), 0, sbt.passNonce(tokenId));
        sbt.rotateKeyWithSLHDSA(tokenId, 0, newPk, _signMl(newPk, digest), paper, _signSlh(paper, digest));
    }

    function test_BillsCanSettleInAnyOrderButOnlyOnce() public {
        uint256 id = _open(sponsorA, address(0), 1 ether, 1 ether);
        bytes32 vid = _claimOpen(id, pk, alice);
        SigilVault.RedeemRequest memory first = _loose(pk, vid, 0.1 ether, "first");
        SigilVault.RedeemRequest memory second = _loose(pk, vid, 0.2 ether, "second");
        SigilVault.RedeemRequest memory ordered = _bill(pk, vid, grocer, 0.3 ether, "ordered");

        vault.redeemVoucher(second);
        vault.redeemVoucher(first);
        // Loose bills don't use up the nonce, so one that was signed for its place still fits.
        vault.redeemVoucher(ordered);
        assertEq(grocer.balance, 0.597 ether);

        vm.expectRevert(SigilVault.BillAlreadySettled.selector);
        vault.redeemVoucher(first);
        vm.expectRevert(SigilVault.InvalidNonce.selector);
        vault.redeemVoucher(ordered);
        // Nor can an ordered bill be passed off as a loose one.
        ordered.nonce = ANY;
        ordered.billId = "another";
        vm.expectRevert(SigilVault.InvalidMLDSASignature.selector);
        vault.redeemVoucher(ordered);
        _assertBalanced(id);
    }

    function test_SettleBillsPaysTheGoodOnesAndSkipsTheRest() public {
        uint256 id = _open(sponsorA, address(0), 1 ether, 2 ether);
        bytes32 hers = _claimOpen(id, pk, alice);
        bytes memory otherPk = _makeMlPk("V2_OTHER");
        bytes32 theirs = _claimOpen(id, otherPk, bob);

        SigilVault.RedeemRequest[] memory bills = new SigilVault.RedeemRequest[](4);
        bills[0] = _loose(pk, hers, 0.7 ether, "a");
        bills[1] = _loose(pk, hers, 0.7 ether, "b"); // spent twice while offline
        bills[2] = _loose(otherPk, theirs, 0.5 ether, "c");
        bills[2].amount = 0.9 ether; // changed after signing
        bills[3] = _loose(otherPk, theirs, 0.4 ether, "d");

        vm.expectEmit(address(vault));
        emit SigilVault.BillSkipped(hers, "b", SigilVault.InsufficientVoucherBalance.selector);
        vm.expectEmit(address(vault));
        emit SigilVault.BillSkipped(theirs, "c", SigilVault.InvalidMLDSASignature.selector);
        bool[] memory paid = vault.settleBills(bills);
        assertTrue(paid[0] && !paid[1] && !paid[2] && paid[3]);
        assertEq(grocer.balance, 1.0945 ether);
        assertFalse(vault.billSettled(hers, "b"));
        _assertBalanced(id);

        // Sending the same batch again pays nobody twice.
        paid = vault.settleBills(bills);
        assertFalse(paid[0] || paid[1] || paid[2] || paid[3]);
        assertEq(grocer.balance, 1.0945 ether);
    }

    function test_SettleBillsNeverSkipsForLackOfGas() public {
        uint256 id = _open(sponsorA, address(0), 1 ether, 1 ether);
        bytes32 vid = _claimOpen(id, pk, alice);
        SigilVault.RedeemRequest[] memory bills = new SigilVault.RedeemRequest[](1);
        bills[0] = _loose(pk, vid, 0.1 ether, "a");
        bytes memory data = abi.encodeCall(vault.settleBills, (bills));
        for (uint256 gas_ = 50_000; gas_ < 700_000; gas_ += 25_000) {
            uint256 snap = vm.snapshotState();
            (bool ok, bytes memory ret) = address(vault).call{gas: gas_}(data);
            if (ok) assertTrue(abi.decode(ret, (bool[]))[0], "succeeded without paying");
            vm.revertToState(snap);
        }
    }

    function test_SettleOneIsNotForOutsiders() public {
        uint256 id = _open(sponsorA, address(0), 1 ether, 1 ether);
        bytes32 vid = _claimOpen(id, pk, alice);
        SigilVault.RedeemRequest memory bill = _loose(pk, vid, 0.1 ether, "a");
        vm.expectRevert(SigilVault.OnlySelf.selector);
        vault.settleOne(bill);
    }

    function test_PaperBackupBringsVouchersToTheNewKey() public {
        uint256 one = _open(sponsorA, address(0), 1 ether, 2 ether);
        uint256 two = _open(sponsorA, address(0), 2 ether, 4 ether);
        bytes32 oldOne = _claimOpen(one, pk, alice);
        _claimOpen(two, pk, alice);
        vault.redeemVoucher(_loose(pk, oldOne, 0.25 ether, "before"));
        SigilVault.RedeemRequest memory stolen = _loose(pk, oldOne, 0.5 ether, "stolen");

        uint256[] memory ids = new uint256[](3);
        (ids[0], ids[1], ids[2]) = (one, two, 99);
        bytes32 oldKey = keccak256(pk);
        vm.expectRevert(SigilVault.KeyNotReplaced.selector);
        vault.recoverVouchers(oldKey, ids);

        // Replaced twice, to show that the links are followed to the end.
        bytes memory middle = _makeMlPk("V2_MIDDLE");
        bytes memory last = _makeMlPk("V2_LAST");
        _replaceKey(pk, middle);
        _replaceKey(middle, last);
        vm.prank(bob); // anyone can send it
        uint256[] memory moved = vault.recoverVouchers(oldKey, ids);
        assertEq(moved[0], 0.75 ether);
        assertEq(moved[1], 2 ether);
        assertEq(moved[2], 0);

        // The old key is left with nothing, and the new one can spend.
        vm.expectRevert(SigilVault.VoucherInactive.selector);
        vault.redeemVoucher(stolen);
        bytes32 newOne = vault.computeVoucherId(one, keccak256(last));
        vault.redeemVoucher(_loose(last, newOne, 0.75 ether, "after"));
        assertEq(vault.recoverVouchers(oldKey, ids)[0], 0);
        _assertBalanced(one);
        _assertBalanced(two);

        SigilVault.Voucher[] memory held = vault.vouchersOfKey(keccak256(last), 1, 5);
        assertEq(held.length, 5);
        assertEq(held[0].balance, 0);
        assertEq(held[1].balance, 2 ether);
        assertEq(held[1].owner, alice);
        assertFalse(held[4].active);
    }

    function test_RecoveryDoesNotReviveACancelledVoucher() public {
        uint256 id = _open(sponsorA, address(0), 1 ether, 1 ether);
        bytes32 vid = _claimOpen(id, pk, alice);
        _cancel(id, vid);
        _replaceKey(pk, _makeMlPk("V2_NEW"));
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        assertEq(vault.recoverVouchers(keccak256(pk), ids)[0], 0);
        (,,,,, bool active, bool cancelled) = vault.vouchers(vid);
        assertTrue(!active && cancelled);
    }

    function test_PrivateListWithADifferentAmountForEachPerson() public {
        uint256 id = vault.nextCampaignId();
        bytes32 n1 = keccak256("one");
        bytes32 n2 = keccak256("two");
        bytes32 l1 = keccak256(abi.encodePacked(id, uint32(1), n1, uint256(3 ether)));
        bytes32 l2 = keccak256(abi.encodePacked(id, uint32(1), n2, uint256(1 ether)));
        (bytes32[3] memory ml, bytes32[3] memory slh) = _defaultGuardians();
        vm.prank(sponsorA);
        vault.createCampaignAs{value: 4 ether}(
            id,
            SigilVault.CreateCampaignParams(
                "Payday", address(0), 1 ether, uint64(block.timestamp + 1 days), true, _pairHash(l1, l2), 0, ml, slh,
                new address[](0), 4 ether
            )
        );
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = l2;
        bytes32 key = keccak256(pk);
        bytes memory sig = _signMl(pk, vault.claimDigest(id, 1, n1, key, alice));

        // Not a wei more or less than the list says, and not through the fixed-amount door.
        vm.expectRevert(SigilVault.InvalidMerkleProof.selector);
        vault.claimAmount(id, n1, proof, 3 ether + 1, alice, pk, sig);
        vm.expectRevert(SigilVault.InvalidMerkleProof.selector);
        vault.claimVoucher(id, n1, proof, "", alice, pk, sig);

        bytes32 vid = vault.claimAmount(id, n1, proof, 3 ether, alice, pk, sig);
        (,,, uint256 balance,,,) = vault.vouchers(vid);
        assertEq(balance, 3 ether);
        vm.expectRevert(SigilVault.NullifierAlreadyUsed.selector);
        vault.claimAmount(id, n1, proof, 3 ether, alice, pk, sig);
        _assertBalanced(id);
    }

    function test_AmountClaimsNeedAPrivateList() public {
        uint256 id = _open(sponsorA, address(0), 1 ether, 5 ether);
        bytes32 key = keccak256(pk);
        bytes memory sig = _signMl(pk, vault.claimDigest(id, 1, "n", key, alice));
        vm.expectRevert(SigilVault.InvalidMerkleProof.selector);
        vault.claimAmount(id, "n", new bytes32[](0), 5 ether, alice, pk, sig);
    }

    function test_LaunchStopsIfAnotherCampaignTookTheNumber() public {
        uint256 expected = vault.nextCampaignId();
        _open(sponsorB, address(0), 1 ether, 1 ether);
        (bytes32[3] memory ml, bytes32[3] memory slh) = _defaultGuardians();
        vm.prank(sponsorA);
        vm.expectRevert(SigilVault.CampaignNumberTaken.selector);
        vault.createCampaignAs{value: 1 ether}(
            expected,
            SigilVault.CreateCampaignParams(
                "Late", address(0), 1 ether, uint64(block.timestamp + 1 days), true, 0, 0, ml, slh, new address[](0), 1 ether
            )
        );
    }
}

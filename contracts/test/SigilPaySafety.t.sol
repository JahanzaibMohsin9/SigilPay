// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SigilPayBase} from "./SigilPay.t.sol";
import {SigilVault} from "../src/SigilVault.sol";
import {SigilPassSBT} from "../src/SigilPassSBT.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/// @dev Funds a campaign, then refuses to take its money back until told otherwise.
contract StubbornSponsor {
    SigilVault internal immutable vault;

    constructor(SigilVault _vault) {
        vault = _vault;
    }

    function fund(uint256 campaignId) external payable {
        vault.fundCampaign{value: msg.value}(campaignId, msg.value);
    }

    function collect(address to) external {
        vault.withdrawRefund(address(0), to);
    }
}

/// @dev Spends all the gas it is given when it receives OKB.
contract GasBurner is StubbornSponsor {
    constructor(SigilVault _vault) StubbornSponsor(_vault) {}

    receive() external payable {
        while (true) {}
    }
}

contract FeeToken is MockERC20 {
    constructor() MockERC20("Fee", "FEE", 18) {}

    function transferFrom(address from, address to, uint256 amount) external override returns (bool) {
        balanceOf[from] -= amount;
        balanceOf[to] += amount - amount / 100;
        return true;
    }
}

abstract contract SafetyBase is SigilPayBase {
    function _open(address sponsor, address asset, uint256 each, uint256 funding) internal returns (uint256 id) {
        (bytes32[3] memory ml, bytes32[3] memory slh) = _defaultGuardians();
        SigilVault.CreateCampaignParams memory p = SigilVault.CreateCampaignParams({
            title: "Safety",
            asset: asset,
            voucherAmount: each,
            expiresAt: uint64(block.timestamp + 1 days),
            openMerchants: true,
            merkleRoot: bytes32(0),
            accessCodeHash: bytes32(0),
            mlDsaGuardians: ml,
            slhDsaColdGuardians: slh,
            initialMerchants: new address[](0),
            initialFunding: funding
        });
        vm.prank(sponsor);
        id = vault.createCampaign{value: asset == address(0) ? funding : 0}(p);
    }

    function _claimOpen(uint256 id, bytes memory pk, address owner) internal returns (bytes32) {
        bytes32 keyHash = keccak256(pk);
        bytes32 nullifier = keccak256(abi.encodePacked("SIGIL_OPEN_DROP", id, uint32(1), keyHash));
        bytes memory sig = _signMl(pk, vault.claimDigest(id, 1, nullifier, keyHash, owner));
        return vault.claimVoucher(id, nullifier, new bytes32[](0), "", owner, pk, sig);
    }

    function _bill(bytes memory pk, bytes32 vid, address shop, uint256 amount, bytes32 billId)
        internal
        view
        returns (SigilVault.RedeemRequest memory)
    {
        (, , , , uint64 nonce, , ) = vault.vouchers(vid);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _signMl(pk, vault.redeemDigest(vid, shop, amount, billId, nonce, deadline));
        return SigilVault.RedeemRequest(vid, shop, amount, billId, nonce, deadline, pk, sig);
    }

    function _cancel(uint256 id, bytes32 vid) internal {
        bytes32 digest = vault.guardianActionDigest(
            id, vault.getCampaign(id).guardianNonce, keccak256(abi.encodePacked("CANCEL_VOUCHER", vid))
        );
        vault.guardianCancelVoucher(
            id, vid, SigilVault.DualSigBundle(gMlPk1, _signMl(gMlPk1, digest), gMlPk2, _signMl(gMlPk2, digest))
        );
    }

    function _assertBalanced(uint256 id) internal view {
        (bool ok,,) = vault.checkAccountingInvariant(id);
        assertTrue(ok, "books balance");
    }
}

/// @dev One test for each way the first mainnet deployment could lose or strand money.
contract SigilPaySafetyTest is SafetyBase {
    function test_CampaignCannotBeFundedWithATokenThatDoesNotExistYet() public {
        address future = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        (bytes32[3] memory ml, bytes32[3] memory slh) = _defaultGuardians();
        SigilVault.CreateCampaignParams memory p = SigilVault.CreateCampaignParams(
            "Phantom", future, 1000e6, uint64(block.timestamp + 1 days), true, 0, 0, ml, slh, new address[](0), 1000e6
        );
        vm.expectRevert(SigilVault.NotAToken.selector);
        vault.createCampaign(p);
        // Nor can it be set up empty now and topped up later.
        p.initialFunding = 0;
        vm.expectRevert(SigilVault.NotAToken.selector);
        vault.createCampaign(p);
    }

    function test_FeeOnTransferTokenIsCountedAtWhatArrived() public {
        FeeToken token = new FeeToken();
        token.mint(sponsorA, 100 ether);
        uint256 id = _open(sponsorA, address(token), 1 ether, 100 ether);
        assertEq(vault.getCampaign(id).totalFunded, 99 ether);
        assertEq(token.balanceOf(address(vault)), 99 ether);
        _assertBalanced(id);
    }

    function test_SponsorThatRefusesMoneyCannotBlockTheRest() public {
        uint256 id = _open(sponsorA, address(0), 0.1 ether, 1 ether);
        StubbornSponsor stubborn = new StubbornSponsor(vault);
        GasBurner burner = new GasBurner(vault);
        vm.deal(address(this), 2 ether);
        stubborn.fund{value: 0.5 ether}(id);
        burner.fund{value: 0.5 ether}(id);
        vm.prank(sponsorB);
        vault.fundCampaign{value: 1 ether}(id, 1 ether);

        vm.warp(block.timestamp + 2 days);
        uint256 before = sponsorA.balance;
        vault.refundExpired{gas: 1_000_000}(id);
        assertEq(sponsorA.balance - before, 1 ether);
        assertEq(sponsorB.balance, 100 ether);
        assertEq(vault.refundOwed(address(0), address(stubborn)), 0.5 ether);
        assertEq(vault.refundOwed(address(0), address(burner)), 0.5 ether);
        assertEq(address(vault).balance, 1 ether);
        _assertBalanced(id);

        vm.expectRevert(SigilVault.ZeroAddress.selector);
        stubborn.collect(address(0));
        stubborn.collect(bob);
        assertEq(bob.balance, 0.5 ether);
        vm.expectRevert(SigilVault.NothingToRefund.selector);
        stubborn.collect(bob);
        vm.expectRevert(SigilVault.CampaignAlreadyRefunded.selector);
        vault.refundExpired(id);
    }

    function test_SponsorListIsCappedSoRefundsStayAffordable() public {
        uint256 id = _open(sponsorA, address(0), 0.1 ether, 1 ether);
        uint256 cap = vault.MAX_SPONSORS();
        for (uint256 i = 1; i < cap; i++) {
            address spammer = address(uint160(0x10000 + i));
            vm.deal(spammer, 1);
            vm.prank(spammer);
            vault.fundCampaign{value: 1}(id, 1);
        }
        vm.prank(sponsorB);
        vm.expectRevert(SigilVault.TooManySponsors.selector);
        vault.fundCampaign{value: 1 ether}(id, 1 ether);
        vm.prank(sponsorA);
        vault.fundCampaign{value: 1 ether}(id, 1 ether);

        vm.warp(block.timestamp + 2 days);
        uint256 gasBefore = gasleft();
        vault.refundExpired(id);
        assertLt(gasBefore - gasleft(), 8_000_000);
        assertEq(address(vault).balance, 0);
    }

    function test_VoucherCancelledAfterTheRefundIsPaidBackToo() public {
        uint256 id = _open(sponsorA, address(0), 0.1 ether, 1 ether);
        bytes32 vid = _claimOpen(id, _makeMlPk("LATE_CANCEL"), alice);
        vm.warp(block.timestamp + 2 days);
        vault.refundExpired(id);
        _cancel(id, vid);
        vault.refundExpired(id);
        assertEq(sponsorA.balance, 100 ether);
        assertEq(address(vault).balance, 0);
        _assertBalanced(id);
    }

    function test_SomeoneElseUsingABillNumberFirstDoesNotBlockIt() public {
        uint256 id = _open(sponsorA, address(0), 0.1 ether, 1 ether);
        bytes memory alicePk = _makeMlPk("ALICE_BILL");
        bytes memory malloryPk = _makeMlPk("MALLORY_BILL");
        bytes32 hers = _claimOpen(id, alicePk, alice);
        bytes32 theirs = _claimOpen(id, malloryPk, bob);
        bytes32 billId = keccak256("seen in the mempool");
        vault.redeemVoucher(_bill(malloryPk, theirs, bob, 1, billId));
        vault.redeemVoucher(_bill(alicePk, hers, grocer, 0.05 ether, billId));
        assertEq(grocer.balance, 0.04975 ether);

        // The same customer still can't pay one bill twice.
        SigilVault.RedeemRequest memory again = _bill(alicePk, hers, grocer, 0.05 ether, billId);
        vm.expectRevert(SigilVault.BillAlreadySettled.selector);
        vault.redeemVoucher(again);
    }

    function test_ReturnPassFreesAnAddressForItsOwnPass() public {
        (uint256 strangers, bytes memory strangerPk) = _mintPass("STRANGER", alice);
        vm.prank(alice);
        assertEq(sbt.returnPass(), strangers);
        assertEq(sbt.tokenOfOwner(alice), 0);
        assertTrue(sbt.ownerOf(strangers) != alice);

        // The stranger can't put it back, or put another one there.
        bytes32 keyHash = keccak256(strangerPk);
        bytes memory link = _signMl(strangerPk, sbt.linkWalletDigest(strangers, alice, sbt.passNonce(strangers)));
        vm.expectRevert(SigilPassSBT.SelfLinkOnly.selector);
        sbt.linkWallet(alice, strangerPk, link);
        bytes memory otherPk = _makeMlPk("STRANGER_2");
        bytes memory mint = _signMl(otherPk, sbt.mintDigest(alice, keccak256(otherPk)));
        vm.expectRevert(SigilPassSBT.SelfLinkOnly.selector);
        sbt.mintWithProof(alice, otherPk, mint);

        // Their key still controls the pass it earned.
        link = _signMl(strangerPk, sbt.linkWalletDigest(strangers, bob, sbt.passNonce(strangers)));
        sbt.linkWallet(bob, strangerPk, link);
        assertEq(sbt.ownerOf(strangers), bob);
        assertEq(sbt.tokenOfKeyHash(keyHash), strangers);

        // Claims for the address still work, and it can mint its own pass.
        uint256 id = _open(sponsorA, address(0), 0.1 ether, 1 ether);
        bytes memory alicePk = _makeMlPk("ALICE_OWN");
        _claimOpen(id, alicePk, alice);
        assertFalse(sbt.hasPass(alice));
        mint = _signMl(alicePk, sbt.mintDigest(alice, keccak256(alicePk)));
        vm.prank(alice);
        sbt.mintWithProof(alice, alicePk, mint);
        assertTrue(sbt.hasPass(alice));
    }

    function test_ReturnPassNeedsAPassAndFindsAFreeAddress() public {
        vm.prank(bob);
        vm.expectRevert(SigilPassSBT.TokenDoesNotExist.selector);
        sbt.returnPass();

        // Someone could fill the first parking address ahead of time.
        address first = address(uint160(uint256(keccak256(abi.encodePacked("SIGILPASS_PARKED_V1", uint256(1), uint256(0))))));
        (uint256 tokenId,) = _mintPass("FIRST", alice);
        assertEq(tokenId, 1);
        _mintPass("SQUATTER", first);
        vm.prank(alice);
        sbt.returnPass();
        assertEq(sbt.tokenOfOwner(alice), 0);
        assertTrue(sbt.ownerOf(1) != first);
    }
}

/// @dev Random campaigns, claims, payments, cancellations, key recoveries and refunds in OKB.
contract VaultHandler is SafetyBase {
    uint256 public campaigns;
    bytes[] internal keys;
    bytes32[] internal claimed;
    bytes[] internal claimedBy;
    StubbornSponsor public stubborn;
    uint256 internal bills;
    uint256 public recoveries;

    constructor() {
        setUp();
        stubborn = new StubbornSponsor(vault);
        for (uint256 i = 0; i < 4; i++) keys.push(_makeMlPk(string(abi.encodePacked("H", i))));
        create(3 ether);
    }

    function create(uint96 funding) public {
        if (campaigns >= 5) return;
        uint256 amount = bound(funding, 1, 5 ether);
        campaigns = _open(sponsorA, address(0), amount / 3 + 1, amount);
    }

    function fund(uint256 which, uint96 amount, bool refuses) external {
        uint256 id = bound(which, 1, campaigns);
        uint256 value = bound(amount, 1, 1 ether);
        vm.deal(address(this), value);
        if (refuses) {
            try stubborn.fund{value: value}(id) {} catch {}
        } else {
            vm.deal(sponsorB, value);
            vm.prank(sponsorB);
            try vault.fundCampaign{value: value}(id, value) {} catch {}
        }
    }

    function claim(uint256 which, uint256 who) external {
        bytes memory pk = keys[who % keys.length];
        try this.claimFor(bound(which, 1, campaigns), pk, address(uint160(0xD000 + (who % keys.length)))) returns (bytes32 vid) {
            claimed.push(vid);
            claimedBy.push(pk);
        } catch {}
    }

    function claimFor(uint256 id, bytes memory pk, address owner) external returns (bytes32) {
        return _claimOpen(id, pk, owner);
    }

    function pay(uint256 which, uint96 amount) external {
        if (claimed.length == 0) return;
        uint256 i = which % claimed.length;
        (,,, uint256 balance,,,) = vault.vouchers(claimed[i]);
        if (balance == 0) return;
        try vault.redeemVoucher(
            _bill(claimedBy[i], claimed[i], grocer, bound(amount, 1, balance), keccak256(abi.encode(++bills)))
        ) {} catch {}
    }

    /// @dev Sends loose bills that may add up to more than the voucher holds.
    function payMany(uint256 which, uint96 a, uint96 b) external {
        if (claimed.length == 0) return;
        uint256 i = which % claimed.length;
        SigilVault.RedeemRequest[] memory reqs = new SigilVault.RedeemRequest[](2);
        for (uint256 n = 0; n < 2; n++) {
            uint256 amount = bound(n == 0 ? a : b, 1, 2 ether);
            bytes32 billId = keccak256(abi.encode(++bills));
            uint64 deadline = uint64(block.timestamp + 1 hours);
            bytes memory sig =
                _signMl(claimedBy[i], vault.redeemDigest(claimed[i], grocer, amount, billId, type(uint64).max, deadline));
            reqs[n] = SigilVault.RedeemRequest(claimed[i], grocer, amount, billId, type(uint64).max, deadline, claimedBy[i], sig);
        }
        vault.settleBills(reqs);
    }

    /// @dev Replaces a key with its paper backup, then moves its vouchers in every campaign.
    function recover(uint256 who) external {
        uint256 i = who % keys.length;
        bytes memory old = keys[i];
        uint256 tokenId = sbt.tokenOfKeyHash(keccak256(old));
        if (tokenId == 0) return;
        bytes memory paper = _makeSlhPk("HANDLER_PAPER");
        if (sbt.recoveryHashOf(tokenId) == 0) {
            bytes32 set = sbt.setRecoveryKeyDigest(tokenId, keccak256(paper), sbt.passNonce(tokenId));
            sbt.setRecoveryKey(keccak256(paper), old, _signMl(old, set));
        }
        bytes memory fresh = _makeMlPk(string(abi.encodePacked("R", ++bills)));
        bytes32 digest = sbt.rotateKeyDigest(tokenId, keccak256(fresh), 0, sbt.passNonce(tokenId));
        sbt.rotateKeyWithSLHDSA(tokenId, 0, fresh, _signMl(fresh, digest), paper, _signSlh(paper, digest));
        uint256[] memory ids = new uint256[](campaigns);
        for (uint256 id = 1; id <= campaigns; id++) ids[id - 1] = id;
        uint256[] memory moved = vault.recoverVouchers(keccak256(old), ids);
        keys[i] = fresh;
        for (uint256 id = 1; id <= campaigns; id++) {
            if (moved[id - 1] == 0) continue;
            claimed.push(vault.computeVoucherId(id, keccak256(fresh)));
            claimedBy.push(fresh);
            recoveries++;
        }
    }

    function cancel(uint256 which) external {
        if (claimed.length == 0) return;
        bytes32 vid = claimed[which % claimed.length];
        (uint256 id,,,,, bool active,) = vault.vouchers(vid);
        if (active) _cancel(id, vid);
    }

    function refund(uint256 which) external {
        try vault.refundExpired(bound(which, 1, campaigns)) {} catch {}
    }

    function wait(uint16 time) external {
        vm.warp(block.timestamp + time);
    }

    /// @return held OKB in the vault, and what it owes across every campaign.
    function totals() external view returns (uint256 held, uint256 owed) {
        held = address(vault).balance;
        owed = vault.refundOwed(address(0), address(stubborn));
        for (uint256 id = 1; id <= campaigns; id++) {
            SigilVault.Campaign memory c = vault.getCampaign(id);
            owed += c.unclaimedBalance + c.totalHeldInVouchers;
            _assertBalanced(id);
        }
    }
}

contract VaultSolvencyTest is SafetyBase {
    VaultHandler internal handler;

    function setUp() public override {
        handler = new VaultHandler();
        bytes4[] memory calls = new bytes4[](9);
        calls[0] = VaultHandler.create.selector;
        calls[1] = VaultHandler.fund.selector;
        calls[2] = VaultHandler.claim.selector;
        calls[3] = VaultHandler.pay.selector;
        calls[4] = VaultHandler.cancel.selector;
        calls[5] = VaultHandler.refund.selector;
        calls[6] = VaultHandler.wait.selector;
        calls[7] = VaultHandler.payMany.selector;
        calls[8] = VaultHandler.recover.selector;
        targetContract(address(handler));
        targetSelector(FuzzSelector({addr: address(handler), selectors: calls}));
    }

    /// @dev The random calls only mean something if they can reach the interesting states.
    function test_HandlerReachesRecovery() public {
        handler.claim(0, 0);
        handler.recover(0);
        handler.payMany(1, 1, type(uint96).max);
        assertEq(handler.recoveries(), 1);
        invariant_VaultHoldsExactlyWhatItOwes();
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 60
    function invariant_VaultHoldsExactlyWhatItOwes() public view {
        (uint256 held, uint256 owed) = handler.totals();
        assertEq(held, owed);
    }
}

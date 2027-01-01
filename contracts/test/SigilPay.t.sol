// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import {XLayerPQ} from "../src/libraries/XLayerPQ.sol";
import {SigilPassSBT} from "../src/SigilPassSBT.sol";
import {SigilVault} from "../src/SigilVault.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/**
 * @dev Deterministic test-only precompile harness etched at X Layer's PQ precompile addresses
 *      during local Foundry runs. Enforces exact byte lengths and rejects tampered bytes.
 *      Real NIST ML-DSA-65 & SLH-DSA-SHA2-128s verification is tested live against X Layer
 *      mainnet via `npm run probe:pq` and `npm run judge`.
 */
contract MockMLDSA65Precompile {
    fallback(bytes calldata input) external returns (bytes memory) {
        if (input.length != 1952 + 3309 + 32) {
            return abi.encode(uint256(0));
        }
        bytes calldata pk = input[0:1952];
        bytes calldata sig = input[1952:5261];
        bytes calldata msg32 = input[5261:5293];
        bytes32 expectedTag = keccak256(abi.encodePacked("MLDSA65_VALID", keccak256(pk), msg32));
        bytes32 actualTag = bytes32(sig[0:32]);
        return abi.encode(actualTag == expectedTag ? uint256(1) : uint256(0));
    }
}

contract MockSLHDSAPrecompile {
    fallback(bytes calldata input) external returns (bytes memory) {
        if (input.length != 32 + 32 + 7856) {
            return abi.encode(uint256(0));
        }
        bytes calldata pk = input[0:32];
        bytes calldata msg32 = input[32:64];
        bytes calldata sig = input[64:7920];
        bytes32 expectedTag = keccak256(abi.encodePacked("SLHDSA_VALID", keccak256(pk), msg32));
        bytes32 actualTag = bytes32(sig[0:32]);
        return abi.encode(actualTag == expectedTag ? uint256(1) : uint256(0));
    }
}

/// @dev Deploys the contracts and makes keys and signatures for the mock precompiles.
abstract contract SigilPayBase is Test {
    SigilPassSBT internal sbt;
    SigilVault internal vault;
    MockERC20 internal usdt;

    address internal treasury = address(0xFEE1);
    address internal sponsorA = address(0xA001);
    address internal sponsorB = address(0xA002);
    address internal sponsorC = address(0xA003);
    address internal alice = address(0xB001);
    address internal bob = address(0xB002);
    address internal grocer = address(0xC001);
    address internal airline = address(0xC002);

    bytes internal gMlPk1;
    bytes internal gMlPk2;
    bytes internal gMlPk3;
    bytes internal gSlhPk1;
    bytes internal gSlhPk2;
    bytes internal gSlhPk3;

    function setUp() public virtual {
        MockMLDSA65Precompile mlStub = new MockMLDSA65Precompile();
        MockSLHDSAPrecompile slhStub = new MockSLHDSAPrecompile();
        vm.etch(XLayerPQ.ML_DSA_65_PRECOMPILE, address(mlStub).code);
        vm.etch(XLayerPQ.SLH_DSA_128S_PRECOMPILE, address(slhStub).code);

        sbt = new SigilPassSBT();
        vault = new SigilVault(address(sbt), treasury, 50); // 0.50% commercial fee
        sbt.setVault(address(vault));

        usdt = new MockERC20("Tether USD", "USDT", 6);
        usdt.mint(sponsorA, 1_000_000e6);
        usdt.mint(sponsorB, 1_000_000e6);
        usdt.mint(sponsorC, 1_000_000e6);

        vm.deal(sponsorA, 100 ether);
        vm.deal(sponsorB, 100 ether);
        vm.deal(sponsorC, 100 ether);

        gMlPk1 = _makeMlPk("GUARDIAN_ML_1");
        gMlPk2 = _makeMlPk("GUARDIAN_ML_2");
        gMlPk3 = _makeMlPk("GUARDIAN_ML_3");

        gSlhPk1 = _makeSlhPk("GUARDIAN_SLH_1");
        gSlhPk2 = _makeSlhPk("GUARDIAN_SLH_2");
        gSlhPk3 = _makeSlhPk("GUARDIAN_SLH_3");
    }

    // ---- Helper builders ----

    function _makeMlPk(string memory label) internal pure returns (bytes memory pk) {
        pk = new bytes(1952);
        bytes32 h = keccak256(bytes(label));
        assembly {
            mstore(add(pk, 32), h)
        }
    }

    function _makeSlhPk(string memory label) internal pure returns (bytes memory pk) {
        pk = abi.encodePacked(keccak256(bytes(label)));
    }

    function _signMl(bytes memory pk, bytes32 digest) internal pure returns (bytes memory sig) {
        sig = new bytes(3309);
        bytes32 tag = keccak256(abi.encodePacked("MLDSA65_VALID", keccak256(pk), digest));
        assembly {
            mstore(add(sig, 32), tag)
        }
    }

    function _signSlh(bytes memory pk, bytes32 digest) internal pure returns (bytes memory sig) {
        sig = new bytes(7856);
        bytes32 tag = keccak256(abi.encodePacked("SLHDSA_VALID", keccak256(pk), digest));
        assembly {
            mstore(add(sig, 32), tag)
        }
    }

    function _pairHash(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a <= b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _defaultGuardians()
        internal
        view
        returns (bytes32[3] memory mlG, bytes32[3] memory slhG)
    {
        mlG = [keccak256(gMlPk1), keccak256(gMlPk2), keccak256(gMlPk3)];
        slhG = [keccak256(gSlhPk1), keccak256(gSlhPk2), keccak256(gSlhPk3)];
    }

    function _createPrivateUsdtCampaign(bytes32 root, uint256 fundAmt) internal returns (uint256 id) {
        (bytes32[3] memory mlG, bytes32[3] memory slhG) = _defaultGuardians();
        address[] memory merchants = new address[](1);
        merchants[0] = grocer;

        vm.startPrank(sponsorA);
        usdt.approve(address(vault), fundAmt);
        id = vault.createCampaign(
            SigilVault.CreateCampaignParams({
                title: "X Layer Q1 Merchant Rebate",
                asset: address(usdt),
                voucherAmount: 50e6,
                expiresAt: uint64(block.timestamp + 7 days),
                openMerchants: false,
                merkleRoot: root,
                accessCodeHash: bytes32(0),
                mlDsaGuardians: mlG,
                slhDsaColdGuardians: slhG,
                initialMerchants: merchants,
                initialFunding: fundAmt
            })
        );
        vm.stopPrank();
    }

    function _mintPass(string memory label, address to) internal returns (uint256 tokenId, bytes memory pk) {
        pk = _makeMlPk(label);
        tokenId = sbt.mintWithProof(to, pk, _signMl(pk, sbt.mintDigest(to, keccak256(pk))));
    }
}

contract SigilPayTest is SigilPayBase {
    // ---- Tests ----

    function test_DirectSBTMintAndSoulboundLock() public {
        bytes memory userPk = _makeMlPk("ALICE_SBT");
        bytes32 keyHash = keccak256(userPk);
        bytes32 digest = sbt.mintDigest(alice, keyHash);
        bytes memory sig = _signMl(userPk, digest);

        uint256 tid = sbt.mintWithProof(alice, userPk, sig);
        assertEq(tid, 1);
        assertEq(sbt.ownerOf(1), alice);
        assertTrue(sbt.locked(1));
        assertTrue(bytes(sbt.tokenURI(1)).length > 100);

        // Soulbound transfers and approvals must revert
        vm.prank(alice);
        vm.expectRevert(SigilPassSBT.SoulboundTransferBlocked.selector);
        sbt.transferFrom(alice, bob, 1);

        vm.prank(alice);
        vm.expectRevert(SigilPassSBT.SoulboundTransferBlocked.selector);
        sbt.approve(bob, 1);
    }

    function test_PrivateMerkleClaimAutoMintsSBTAndBlocksDoubleClaim() public {
        bytes32 nullifierAlice = keccak256("ALICE_SECRET_1");
        bytes32 nullifierBob = keccak256("BOB_SECRET_2");
        bytes32 leafA = keccak256(abi.encodePacked(uint256(1), uint32(1), nullifierAlice));
        bytes32 leafB = keccak256(abi.encodePacked(uint256(1), uint32(1), nullifierBob));
        bytes32 root = _pairHash(leafA, leafB);

        uint256 cid = _createPrivateUsdtCampaign(root, 200e6);

        bytes memory alicePk = _makeMlPk("ALICE_VOUCHER_PK");
        bytes32 keyHash = keccak256(alicePk);
        bytes32 digest = vault.claimDigest(cid, 1, nullifierAlice, keyHash, alice);
        bytes memory sig = _signMl(alicePk, digest);

        bytes32[] memory proof = new bytes32[](1);
        proof[0] = leafB;

        // Sponsored/gasless submission from a relayer address (bob submits on alice's behalf)
        vm.prank(bob);
        bytes32 vid = vault.claimVoucher(cid, nullifierAlice, proof, "", alice, alicePk, sig);

        (, , address owner, uint256 bal, , bool active, ) = vault.vouchers(vid);
        assertEq(owner, alice);
        assertEq(bal, 50e6);
        assertTrue(active);
        assertTrue(sbt.hasPass(alice));
        (, , uint32 txCount, ) = sbt.passData(sbt.tokenOfOwner(alice));
        assertEq(txCount, 1, "one claim is one verified transaction");

        // Double claim must revert
        vm.expectRevert(SigilVault.NullifierAlreadyUsed.selector);
        vault.claimVoucher(cid, nullifierAlice, proof, "", alice, alicePk, sig);

        // Forged ML-DSA signature must revert
        bytes memory forgedSig = _signMl(alicePk, keccak256("WRONG_DIGEST"));
        bytes32[] memory proofB = new bytes32[](1);
        proofB[0] = leafA;
        vm.expectRevert(SigilVault.InvalidMLDSASignature.selector);
        vault.claimVoucher(cid, nullifierBob, proofB, "", bob, alicePk, forgedSig);

        (bool invOk, , ) = vault.checkAccountingInvariant(cid);
        assertTrue(invOk);
    }

    function test_MerchantRedemptionCommercialFeeAndUnapprovedRefusal() public {
        bytes32 nullifierAlice = keccak256("ALICE_MERCHANT_TEST");
        bytes32 leafA = keccak256(abi.encodePacked(uint256(1), uint32(1), nullifierAlice));
        uint256 cid = _createPrivateUsdtCampaign(leafA, 100e6);

        bytes memory alicePk = _makeMlPk("ALICE_PAY_PK");
        bytes32 keyHash = keccak256(alicePk);
        bytes32 vid = vault.claimVoucher(
            cid,
            nullifierAlice,
            new bytes32[](0),
            "",
            alice,
            alicePk,
            _signMl(alicePk, vault.claimDigest(cid, 1, nullifierAlice, keyHash, alice))
        );

        // 1. Unapproved merchant (airline) must be refused
        bytes32 badBill = keccak256("BILL_AIRLINE_1");
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 badDigest = vault.redeemDigest(vid, airline, 20e6, badBill, 0, deadline);
        vm.expectRevert(SigilVault.MerchantNotApproved.selector);
        vault.redeemVoucher(
            SigilVault.RedeemRequest({
                voucherId: vid,
                merchant: airline,
                amount: 20e6,
                billId: badBill,
                nonce: 0,
                deadline: deadline,
                mlDsaPubKey: alicePk,
                mlDsaSig: _signMl(alicePk, badDigest)
            })
        );

        // 2. Approved grocer settles 20 USDT => 19.90 USDT to grocer, 0.10 USDT (0.50%) to treasury
        bytes32 goodBill = keccak256("BILL_GROCER_1");
        bytes32 goodDigest = vault.redeemDigest(vid, grocer, 20e6, goodBill, 0, deadline);
        vault.redeemVoucher(
            SigilVault.RedeemRequest({
                voucherId: vid,
                merchant: grocer,
                amount: 20e6,
                billId: goodBill,
                nonce: 0,
                deadline: deadline,
                mlDsaPubKey: alicePk,
                mlDsaSig: _signMl(alicePk, goodDigest)
            })
        );

        assertEq(usdt.balanceOf(grocer), 19_900_000);
        assertEq(usdt.balanceOf(treasury), 100_000);

        (bool invOk, uint256 lhs, uint256 rhs) = vault.checkAccountingInvariant(cid);
        assertTrue(invOk);
        assertEq(lhs, 100e6);
        assertEq(rhs, 100e6);
    }

    function test_BatchOfflineQRSettlement() public {
        bytes32 nullifierAlice = keccak256("ALICE_OFFLINE_BATCH");
        bytes32 leafA = keccak256(abi.encodePacked(uint256(1), uint32(1), nullifierAlice));
        uint256 cid = _createPrivateUsdtCampaign(leafA, 100e6);

        bytes memory alicePk = _makeMlPk("ALICE_OFFLINE_PK");
        bytes32 keyHash = keccak256(alicePk);
        bytes32 vid = vault.claimVoucher(
            cid,
            nullifierAlice,
            new bytes32[](0),
            "",
            alice,
            alicePk,
            _signMl(alicePk, vault.claimDigest(cid, 1, nullifierAlice, keyHash, alice))
        );

        uint64 deadline = uint64(block.timestamp + 1 days);
        SigilVault.RedeemRequest[] memory batch = new SigilVault.RedeemRequest[](2);

        bytes32 b1 = keccak256("OFFLINE_BILL_1");
        batch[0] = SigilVault.RedeemRequest({
            voucherId: vid,
            merchant: grocer,
            amount: 10e6,
            billId: b1,
            nonce: 0,
            deadline: deadline,
            mlDsaPubKey: alicePk,
            mlDsaSig: _signMl(alicePk, vault.redeemDigest(vid, grocer, 10e6, b1, 0, deadline))
        });

        bytes32 b2 = keccak256("OFFLINE_BILL_2");
        batch[1] = SigilVault.RedeemRequest({
            voucherId: vid,
            merchant: grocer,
            amount: 15e6,
            billId: b2,
            nonce: 1,
            deadline: deadline,
            mlDsaPubKey: alicePk,
            mlDsaSig: _signMl(alicePk, vault.redeemDigest(vid, grocer, 15e6, b2, 1, deadline))
        });

        vault.batchRedeemVouchers(batch);
        assertEq(usdt.balanceOf(grocer), 24_875_000); // 25 USDT - 0.5%
        assertEq(usdt.balanceOf(treasury), 125_000);
        (bool invOk, , ) = vault.checkAccountingInvariant(cid);
        assertTrue(invOk);
    }

    function test_BoundedSpendingPassLimitsAndRevocation() public {
        bytes32 nullifierAlice = keccak256("ALICE_PASS");
        bytes32 leafA = keccak256(abi.encodePacked(uint256(1), uint32(1), nullifierAlice));
        uint256 cid = _createPrivateUsdtCampaign(leafA, 100e6);

        bytes memory alicePk = _makeMlPk("ALICE_MAIN_PK");
        bytes memory helperPk = _makeMlPk("HELPER_PASS_PK");
        bytes32 vid = vault.claimVoucher(
            cid,
            nullifierAlice,
            new bytes32[](0),
            "",
            alice,
            alicePk,
            _signMl(alicePk, vault.claimDigest(cid, 1, nullifierAlice, keccak256(alicePk), alice))
        );

        uint64 passExp = uint64(block.timestamp + 2 hours);
        bytes32 grantDigest = vault.grantPassDigest(vid, keccak256(helperPk), grocer, 15e6, 2, passExp, 0);
        bytes32 passId = vault.grantSpendingPass(
            vid,
            keccak256(helperPk),
            grocer,
            15e6,
            2,
            passExp,
            alicePk,
            _signMl(alicePk, grantDigest)
        );

        // Overspending cap (>15 USDT) reverts
        bytes32 overBill = keccak256("PASS_OVER");
        bytes32 overDigest = vault.passRedeemDigest(passId, grocer, 16e6, overBill, 0, passExp);
        bytes memory overSig = _signMl(helperPk, overDigest);
        vm.expectRevert(SigilVault.PassLimitExceeded.selector);
        vault.redeemWithPass(passId, grocer, 16e6, overBill, passExp, helperPk, overSig);

        // Valid 10 USDT pass spend succeeds
        bytes32 okBill = keccak256("PASS_OK");
        vault.redeemWithPass(
            passId,
            grocer,
            10e6,
            okBill,
            passExp,
            helperPk,
            _signMl(helperPk, vault.passRedeemDigest(passId, grocer, 10e6, okBill, 0, passExp))
        );
        assertEq(usdt.balanceOf(grocer), 9_950_000);

        // Revoke pass, then subsequent spend must revert
        bytes32 revDigest = vault.revokePassDigest(vid, passId, 1);
        vault.revokeSpendingPass(vid, passId, alicePk, _signMl(alicePk, revDigest));

        bytes32 afterRevBill = keccak256("PASS_AFTER_REVOKE");
        bytes32 afterRevDigest = vault.passRedeemDigest(passId, grocer, 2e6, afterRevBill, 1, passExp);
        bytes memory afterRevSig = _signMl(helperPk, afterRevDigest);
        vm.expectRevert(SigilVault.PassInactive.selector);
        vault.redeemWithPass(passId, grocer, 2e6, afterRevBill, passExp, helperPk, afterRevSig);
    }

    function test_DualPQOrthogonalGuardiansAndColdSLHDSACircuitBreaker() public {
        bytes32 nullifierAlice = keccak256("ALICE_GUARD");
        bytes32 leafA = keccak256(abi.encodePacked(uint256(1), uint32(1), nullifierAlice));
        uint256 cid = _createPrivateUsdtCampaign(leafA, 100e6);

        // Tier 2: 2-of-3 SLH-DSA-SHA2-128s cold guardians freeze the campaign
        bytes32 freezeAction = keccak256(abi.encodePacked("COLD_SET_FROZEN", true));
        bytes32 freezeDigest = vault.guardianActionDigest(cid, 0, freezeAction);
        vault.coldSetFrozen(
            cid,
            true,
            SigilVault.DualSigBundle({
                pkA: gSlhPk1,
                sigA: _signSlh(gSlhPk1, freezeDigest),
                pkB: gSlhPk2,
                sigB: _signSlh(gSlhPk2, freezeDigest)
            })
        );

        // Claiming while frozen must revert
        bytes memory alicePk = _makeMlPk("ALICE_FROZEN_PK");
        bytes32 frozenClaimDigest = vault.claimDigest(cid, 1, nullifierAlice, keccak256(alicePk), alice);
        bytes memory frozenClaimSig = _signMl(alicePk, frozenClaimDigest);
        vm.expectRevert(SigilVault.CampaignFrozen.selector);
        vault.claimVoucher(cid, nullifierAlice, new bytes32[](0), "", alice, alicePk, frozenClaimSig);

        // Tier 2: Unfreeze with SLH-DSA cold guardians #2 and #3 (nonce = 1)
        bytes32 unfreezeAction = keccak256(abi.encodePacked("COLD_SET_FROZEN", false));
        bytes32 unfreezeDigest = vault.guardianActionDigest(cid, 1, unfreezeAction);
        vault.coldSetFrozen(
            cid,
            false,
            SigilVault.DualSigBundle({
                pkA: gSlhPk2,
                sigA: _signSlh(gSlhPk2, unfreezeDigest),
                pkB: gSlhPk3,
                sigB: _signSlh(gSlhPk3, unfreezeDigest)
            })
        );

        // Tier 1: 2-of-3 ML-DSA-65 operational guardians approve airline merchant (nonce = 2)
        bytes32 addMerchAction = keccak256(abi.encodePacked("SET_MERCHANT", airline, true));
        bytes32 addMerchDigest = vault.guardianActionDigest(cid, 2, addMerchAction);
        vault.guardianSetMerchant(
            cid,
            airline,
            true,
            SigilVault.DualSigBundle({
                pkA: gMlPk1,
                sigA: _signMl(gMlPk1, addMerchDigest),
                pkB: gMlPk3,
                sigB: _signMl(gMlPk3, addMerchDigest)
            })
        );
        assertTrue(vault.approvedMerchant(cid, airline));

        // Duplicate guardian signer must revert
        bytes32 badAction = keccak256(abi.encodePacked("SET_MERCHANT", airline, false));
        bytes32 badDigest = vault.guardianActionDigest(cid, 3, badAction);
        vm.expectRevert(SigilVault.DuplicateGuardianSigner.selector);
        vault.guardianSetMerchant(
            cid,
            airline,
            false,
            SigilVault.DualSigBundle({
                pkA: gMlPk1,
                sigA: _signMl(gMlPk1, badDigest),
                pkB: gMlPk1,
                sigB: _signMl(gMlPk1, badDigest)
            })
        );
    }

    function test_PublicOKBOpenDropAndDustFreeMultiSponsorRefund() public {
        (bytes32[3] memory mlG, bytes32[3] memory slhG) = _defaultGuardians();
        uint64 exp = uint64(block.timestamp + 1 hours);

        // Three sponsors co-fund an awkward indivisible OKB pool: 1.5 + 0.333333333333333333 + 0.5 = 2.333333333333333333 OKB
        uint256 fA = 1.5 ether;
        uint256 fB = 333_333_333_333_333_333;
        uint256 fC = 0.5 ether;

        vm.prank(sponsorA);
        uint256 cid = vault.createCampaign{value: fA}(
            SigilVault.CreateCampaignParams({
                title: "X Layer Public PQ Red Packet",
                asset: address(0),
                voucherAmount: 0.5 ether,
                expiresAt: exp,
                openMerchants: true,
                merkleRoot: bytes32(0),
                accessCodeHash: keccak256("XLAYERPQ"),
                mlDsaGuardians: mlG,
                slhDsaColdGuardians: slhG,
                initialMerchants: new address[](0),
                initialFunding: fA
            })
        );

        vm.prank(sponsorB);
        vault.fundCampaign{value: fB}(cid, fB);

        vm.prank(sponsorC);
        vault.fundCampaign{value: fC}(cid, fC);

        // Alice claims 0.5 OKB in public open drop
        bytes memory alicePk = _makeMlPk("ALICE_OKB_DROP");
        bytes32 keyHash = keccak256(alicePk);
        bytes32 nullifier = keccak256(abi.encodePacked("SIGIL_OPEN_DROP", cid, uint32(1), keyHash));

        // Wrong access code reverts
        bytes32 dropClaimDigest = vault.claimDigest(cid, 1, nullifier, keyHash, alice);
        bytes memory dropClaimSig = _signMl(alicePk, dropClaimDigest);
        vm.expectRevert(SigilVault.InvalidAccessCode.selector);
        vault.claimVoucher(cid, nullifier, new bytes32[](0), "WRONG", alice, alicePk, dropClaimSig);

        // Correct access code succeeds
        vault.claimVoucher(cid, nullifier, new bytes32[](0), "XLAYERPQ", alice, alicePk, dropClaimSig);

        // Advance past expiry and trigger exact pro-rata refund of remaining 1.833333333333333333 OKB
        vm.warp(exp + 1);
        uint256 balABefore = sponsorA.balance;
        uint256 balBBefore = sponsorB.balance;
        uint256 balCBefore = sponsorC.balance;

        vault.refundExpired(cid);

        uint256 gotA = sponsorA.balance - balABefore;
        uint256 gotB = sponsorB.balance - balBBefore;
        uint256 gotC = sponsorC.balance - balCBefore;

        uint256 expectedUnclaimed = (fA + fB + fC) - 0.5 ether;
        assertEq(gotA + gotB + gotC, expectedUnclaimed); // ZERO wei dust!
        assertGt(gotA, gotC);
        assertGt(gotC, gotB);

        (bool invOk, uint256 lhs, uint256 rhs) = vault.checkAccountingInvariant(cid);
        assertTrue(invOk);
        assertEq(lhs, fA + fB + fC);
        assertEq(rhs, lhs);
    }

    function test_GuardianCancelVoucherAndRoundAdvancement() public {
        bytes32 n1 = keccak256("ROUND1_USER");
        bytes32 leaf1 = keccak256(abi.encodePacked(uint256(1), uint32(1), n1));
        uint256 cid = _createPrivateUsdtCampaign(leaf1, 200e6);

        bytes memory alicePk = _makeMlPk("ALICE_CANCEL");
        bytes32 vid = vault.claimVoucher(
            cid,
            n1,
            new bytes32[](0),
            "",
            alice,
            alicePk,
            _signMl(alicePk, vault.claimDigest(cid, 1, n1, keccak256(alicePk), alice))
        );

        // 2-of-3 ML-DSA-65 guardians cancel lost voucher -> returns 50 USDT to unclaimedBalance
        bytes32 cancelAct = keccak256(abi.encodePacked("CANCEL_VOUCHER", vid));
        bytes32 cancelDig = vault.guardianActionDigest(cid, 0, cancelAct);
        vault.guardianCancelVoucher(
            cid,
            vid,
            SigilVault.DualSigBundle({
                pkA: gMlPk1,
                sigA: _signMl(gMlPk1, cancelDig),
                pkB: gMlPk2,
                sigB: _signMl(gMlPk2, cancelDig)
            })
        );

        SigilVault.Campaign memory c = vault.getCampaign(cid);
        assertEq(c.unclaimedBalance, 200e6);
        assertEq(c.totalHeldInVouchers, 0);

        // Advance to round 2 with new Merkle root
        bytes32 n2 = keccak256("ROUND2_USER");
        bytes32 leaf2 = keccak256(abi.encodePacked(cid, uint32(2), n2));
        bytes32 roundAct = keccak256(abi.encodePacked("ADVANCE_ROUND", leaf2));
        bytes32 roundDig = vault.guardianActionDigest(cid, 1, roundAct);
        vault.guardianAdvanceRound(
            cid,
            leaf2,
            SigilVault.DualSigBundle({
                pkA: gMlPk2,
                sigA: _signMl(gMlPk2, roundDig),
                pkB: gMlPk3,
                sigB: _signMl(gMlPk3, roundDig)
            })
        );

        // User claims in round 2
        vault.claimVoucher(
            cid,
            n2,
            new bytes32[](0),
            "",
            alice,
            alicePk,
            _signMl(alicePk, vault.claimDigest(cid, 2, n2, keccak256(alicePk), alice))
        );
        (bool invOk, , ) = vault.checkAccountingInvariant(cid);
        assertTrue(invOk);
    }

    function test_ColdSLHDSARotatesCompromisedMlDsaGuardians() public {
        bytes32 leaf1 = keccak256(abi.encodePacked(uint256(1), uint32(1), keccak256("ROTATE_U")));
        uint256 cid = _createPrivateUsdtCampaign(leaf1, 100e6);

        bytes memory newMl1 = _makeMlPk("NEW_ML_1");
        bytes memory newMl2 = _makeMlPk("NEW_ML_2");
        bytes memory newMl3 = _makeMlPk("NEW_ML_3");
        bytes32[3] memory rotated = [keccak256(newMl1), keccak256(newMl2), keccak256(newMl3)];

        bytes32 rotAct = keccak256(abi.encodePacked("COLD_ROTATE_MLDSA", rotated[0], rotated[1], rotated[2]));
        bytes32 rotDig = vault.guardianActionDigest(cid, 0, rotAct);
        vault.coldRotateMlDsaGuardians(
            cid,
            rotated,
            SigilVault.DualSigBundle({
                pkA: gSlhPk1,
                sigA: _signSlh(gSlhPk1, rotDig),
                pkB: gSlhPk3,
                sigB: _signSlh(gSlhPk3, rotDig)
            })
        );

        // Old ML-DSA guardians can no longer approve merchants
        bytes32 merchAct = keccak256(abi.encodePacked("SET_MERCHANT", airline, true));
        bytes32 merchDig = vault.guardianActionDigest(cid, 1, merchAct);
        SigilVault.DualSigBundle memory oldBundle = SigilVault.DualSigBundle({
            pkA: gMlPk1,
            sigA: _signMl(gMlPk1, merchDig),
            pkB: gMlPk2,
            sigB: _signMl(gMlPk2, merchDig)
        });
        vm.expectRevert(SigilVault.UnauthorizedGuardian.selector);
        vault.guardianSetMerchant(cid, airline, true, oldBundle);

        // New rotated ML-DSA guardians succeed
        vault.guardianSetMerchant(
            cid,
            airline,
            true,
            SigilVault.DualSigBundle({
                pkA: newMl1,
                sigA: _signMl(newMl1, merchDig),
                pkB: newMl2,
                sigB: _signMl(newMl2, merchDig)
            })
        );
        assertTrue(vault.approvedMerchant(cid, airline));
    }

    function testFuzz_DustFreeThreeSponsorRefund(uint64 a, uint64 b, uint64 cAmt) public {
        uint256 fA = bound(uint256(a), 1e14, 5 ether);
        uint256 fB = bound(uint256(b), 1e14, 5 ether);
        uint256 fC = bound(uint256(cAmt), 1e14, 5 ether);

        (bytes32[3] memory mlG, bytes32[3] memory slhG) = _defaultGuardians();
        uint64 exp = uint64(block.timestamp + 1 hours);

        vm.prank(sponsorA);
        uint256 cid = vault.createCampaign{value: fA}(
            SigilVault.CreateCampaignParams({
                title: "Fuzz Pool",
                asset: address(0),
                voucherAmount: 1e13,
                expiresAt: exp,
                openMerchants: true,
                merkleRoot: bytes32(0),
                accessCodeHash: bytes32(0),
                mlDsaGuardians: mlG,
                slhDsaColdGuardians: slhG,
                initialMerchants: new address[](0),
                initialFunding: fA
            })
        );
        vm.prank(sponsorB);
        vault.fundCampaign{value: fB}(cid, fB);
        vm.prank(sponsorC);
        vault.fundCampaign{value: fC}(cid, fC);

        vm.warp(exp + 1);
        uint256 beforeSum = sponsorA.balance + sponsorB.balance + sponsorC.balance;
        vault.refundExpired(cid);
        uint256 afterSum = sponsorA.balance + sponsorB.balance + sponsorC.balance;

        assertEq(afterSum - beforeSum, fA + fB + fC);
        (bool invOk, , ) = vault.checkAccountingInvariant(cid);
        assertTrue(invOk);
    }

    // ---- SigilPass: wallet linking and SLH-DSA recovery ----

    address internal okxWallet = address(0xD001);

    function _setRecovery(uint256 tokenId, bytes memory pk, bytes memory slhPk) internal {
        bytes32 h = keccak256(slhPk);
        sbt.setRecoveryKey(h, pk, _signMl(pk, sbt.setRecoveryKeyDigest(tokenId, h, sbt.passNonce(tokenId))));
    }

    function test_LinkWalletMovesPassAndStaysSoulbound() public {
        (uint256 id, bytes memory pk) = _mintPass("LINK", alice);
        bytes memory sig = _signMl(pk, sbt.linkWalletDigest(id, okxWallet, 0));

        // Anyone may submit it, such as the relayer.
        vm.prank(bob);
        assertEq(sbt.linkWallet(okxWallet, pk, sig), id);

        assertEq(sbt.ownerOf(id), okxWallet);
        assertEq(sbt.tokenOfOwner(okxWallet), id);
        assertEq(sbt.balanceOf(alice), 0);
        assertFalse(sbt.hasPass(alice));
        assertEq(sbt.passNonce(id), 1);
        assertEq(sbt.tokenOfKeyHash(keccak256(pk)), id);
        assertTrue(sbt.locked(id));

        vm.startPrank(okxWallet);
        vm.expectRevert(SigilPassSBT.SoulboundTransferBlocked.selector);
        sbt.transferFrom(okxWallet, bob, id);
        vm.expectRevert(SigilPassSBT.SoulboundTransferBlocked.selector);
        sbt.safeTransferFrom(okxWallet, bob, id);
        vm.expectRevert(SigilPassSBT.SoulboundTransferBlocked.selector);
        sbt.safeTransferFrom(okxWallet, bob, id, "");
        vm.expectRevert(SigilPassSBT.SoulboundTransferBlocked.selector);
        sbt.approve(bob, id);
        vm.expectRevert(SigilPassSBT.SoulboundTransferBlocked.selector);
        sbt.setApprovalForAll(bob, true);
        vm.stopPrank();
    }

    function test_LinkWalletRefusesReplay() public {
        (uint256 id, bytes memory pk) = _mintPass("LINK_REPLAY", alice);
        bytes memory toOkx = _signMl(pk, sbt.linkWalletDigest(id, okxWallet, 0));
        sbt.linkWallet(okxWallet, pk, toOkx);
        sbt.linkWallet(bob, pk, _signMl(pk, sbt.linkWalletDigest(id, bob, 1)));

        // okxWallet is free again, but the first signature was for nonce 0.
        vm.expectRevert(SigilPassSBT.InvalidMLDSAProof.selector);
        sbt.linkWallet(okxWallet, pk, toOkx);
        assertEq(sbt.ownerOf(id), bob);
    }

    function test_LinkWalletRefusesBadInput() public {
        (uint256 id, bytes memory pk) = _mintPass("LINK_A", alice);
        (, bytes memory otherPk) = _mintPass("LINK_B", bob);

        bytes memory toBob = _signMl(pk, sbt.linkWalletDigest(id, bob, 0));
        vm.expectRevert(SigilPassSBT.AlreadyHasPass.selector);
        sbt.linkWallet(bob, pk, toBob);

        vm.expectRevert(SigilPassSBT.ZeroAddress.selector);
        sbt.linkWallet(address(0), pk, toBob);

        // A signature naming one address can't be used for another.
        vm.expectRevert(SigilPassSBT.InvalidMLDSAProof.selector);
        sbt.linkWallet(okxWallet, pk, toBob);

        bytes memory sig = _signMl(pk, sbt.linkWalletDigest(id, okxWallet, 0));
        sig[5] ^= 0x01;
        vm.expectRevert(SigilPassSBT.InvalidMLDSAProof.selector);
        sbt.linkWallet(okxWallet, pk, sig);

        // Another pass holder's key can't move this pass.
        bytes memory forged = _signMl(otherPk, sbt.linkWalletDigest(id, okxWallet, 0));
        vm.expectRevert(SigilPassSBT.InvalidMLDSAProof.selector);
        sbt.linkWallet(okxWallet, otherPk, forged);

        bytes memory strangerPk = _makeMlPk("NO_PASS");
        vm.expectRevert(SigilPassSBT.TokenDoesNotExist.selector);
        sbt.linkWallet(okxWallet, strangerPk, sig);

        assertEq(sbt.ownerOf(id), alice);
        assertEq(sbt.passNonce(id), 0);
    }

    function test_SetRecoveryKeyOnlyOnceAndOnlyBySigner() public {
        (uint256 id, bytes memory pk) = _mintPass("RECOVERY_SET", alice);
        bytes32 h = keccak256(_makeSlhPk("PAPER"));

        vm.expectRevert(SigilPassSBT.ZeroRecoveryHash.selector);
        sbt.setRecoveryKey(bytes32(0), pk, "");

        bytes memory bad = _signMl(pk, sbt.setRecoveryKeyDigest(id, h, 1)); // wrong nonce
        vm.expectRevert(SigilPassSBT.InvalidMLDSAProof.selector);
        sbt.setRecoveryKey(h, pk, bad);

        _setRecovery(id, pk, _makeSlhPk("PAPER"));
        assertEq(sbt.recoveryHashOf(id), h);

        // A thief holding the ML-DSA key can't swap in their own recovery key.
        bytes32 thief = keccak256(_makeSlhPk("THIEF_PAPER"));
        bytes memory sig = _signMl(pk, sbt.setRecoveryKeyDigest(id, thief, 1));
        vm.expectRevert(SigilPassSBT.RecoveryAlreadySet.selector);
        sbt.setRecoveryKey(thief, pk, sig);
        assertEq(sbt.recoveryHashOf(id), h);
    }

    function test_RotateKeyWithSLHDSARetiresOldKey() public {
        (uint256 id, bytes memory oldPk) = _mintPass("OLD", alice);
        bytes memory paper = _makeSlhPk("PAPER");
        bytes memory newPk = _makeMlPk("NEW");
        bytes32 nextPaper = keccak256(_makeSlhPk("NEXT_PAPER"));
        _setRecovery(id, oldPk, paper);

        bytes32 digest = sbt.rotateKeyDigest(id, keccak256(newPk), nextPaper, 1);
        vm.prank(bob);
        sbt.rotateKeyWithSLHDSA(id, nextPaper, newPk, _signMl(newPk, digest), paper, _signSlh(paper, digest));

        (bytes32 keyHash,, uint32 txCount,) = sbt.passData(id);
        assertEq(keyHash, keccak256(newPk));
        assertEq(txCount, 1);
        assertEq(sbt.tokenOfKeyHash(keccak256(newPk)), id);
        assertEq(sbt.tokenOfKeyHash(keccak256(oldPk)), 0);
        assertEq(sbt.recoveryHashOf(id), nextPaper);
        assertEq(sbt.ownerOf(id), alice);

        // The old key can no longer act for this pass, or get a new one.
        bytes memory sig = _signMl(oldPk, sbt.linkWalletDigest(id, okxWallet, 2));
        vm.expectRevert(SigilPassSBT.TokenDoesNotExist.selector);
        sbt.linkWallet(okxWallet, oldPk, sig);
        sig = _signMl(oldPk, sbt.mintDigest(bob, keccak256(oldPk)));
        vm.expectRevert(SigilPassSBT.KeyRetired.selector);
        sbt.mintWithProof(bob, oldPk, sig);
        vm.prank(address(vault));
        assertEq(sbt.mintFromVault(bob, keccak256(oldPk), SigilPassSBT.Tier.CITIZEN), 0);
        assertFalse(sbt.hasPass(bob));

        // The new key can.
        sbt.linkWallet(okxWallet, newPk, _signMl(newPk, sbt.linkWalletDigest(id, okxWallet, 2)));
        assertEq(sbt.ownerOf(id), okxWallet);

        // The replaced paper key no longer works.
        bytes memory thirdPk = _makeMlPk("THIRD");
        digest = sbt.rotateKeyDigest(id, keccak256(thirdPk), bytes32(0), 3);
        bytes memory mlSig = _signMl(thirdPk, digest);
        bytes memory slhSig = _signSlh(paper, digest);
        vm.expectRevert(SigilPassSBT.WrongRecoveryKey.selector);
        sbt.rotateKeyWithSLHDSA(id, bytes32(0), thirdPk, mlSig, paper, slhSig);
    }

    function test_RotateKeyRefusesBadInputAndReplay() public {
        (uint256 id, bytes memory pk) = _mintPass("ROT_OLD", alice);
        (, bytes memory bobPk) = _mintPass("ROT_BOB", bob);
        bytes memory paper = _makeSlhPk("PAPER");
        bytes memory newPk = _makeMlPk("ROT_NEW");

        bytes32 digest = sbt.rotateKeyDigest(id, keccak256(newPk), bytes32(0), 1);
        bytes memory mlSig = _signMl(newPk, digest);
        bytes memory slhSig = _signSlh(paper, digest);

        vm.expectRevert(SigilPassSBT.NoRecoveryKey.selector);
        sbt.rotateKeyWithSLHDSA(id, bytes32(0), newPk, mlSig, paper, slhSig);
        _setRecovery(id, pk, paper);

        vm.expectRevert(SigilPassSBT.TokenDoesNotExist.selector);
        sbt.rotateKeyWithSLHDSA(99, bytes32(0), newPk, mlSig, paper, slhSig);

        bytes memory badSlh = _signSlh(paper, digest);
        badSlh[3] ^= 0x01;
        vm.expectRevert(SigilPassSBT.InvalidSLHDSAProof.selector);
        sbt.rotateKeyWithSLHDSA(id, bytes32(0), newPk, mlSig, paper, badSlh);

        bytes memory badMl = _signMl(newPk, digest);
        badMl[3] ^= 0x01;
        vm.expectRevert(SigilPassSBT.InvalidMLDSAProof.selector);
        sbt.rotateKeyWithSLHDSA(id, bytes32(0), newPk, badMl, paper, slhSig);

        // Both keys signed "keep the recovery key", so a submitter can't change it.
        vm.expectRevert(SigilPassSBT.InvalidSLHDSAProof.selector);
        sbt.rotateKeyWithSLHDSA(id, keccak256("attacker"), newPk, mlSig, paper, slhSig);

        vm.expectRevert(SigilPassSBT.KeyAlreadyBound.selector);
        sbt.rotateKeyWithSLHDSA(id, bytes32(0), bobPk, mlSig, paper, slhSig);

        sbt.rotateKeyWithSLHDSA(id, bytes32(0), newPk, mlSig, paper, slhSig);
        assertEq(sbt.recoveryHashOf(id), keccak256(paper));

        // Replay, and rotating back to a retired key.
        vm.expectRevert(SigilPassSBT.KeyAlreadyBound.selector);
        sbt.rotateKeyWithSLHDSA(id, bytes32(0), newPk, mlSig, paper, slhSig);
        digest = sbt.rotateKeyDigest(id, keccak256(pk), bytes32(0), 2);
        mlSig = _signMl(pk, digest);
        slhSig = _signSlh(paper, digest);
        vm.expectRevert(SigilPassSBT.KeyRetired.selector);
        sbt.rotateKeyWithSLHDSA(id, bytes32(0), pk, mlSig, paper, slhSig);
    }

    function test_SignaturesDoNotCrossContracts() public {
        (uint256 id, bytes memory pk) = _mintPass("DOMAIN", alice);
        SigilPassSBT other = new SigilPassSBT();
        other.mintWithProof(alice, pk, _signMl(pk, other.mintDigest(alice, keccak256(pk))));

        bytes memory sig = _signMl(pk, other.linkWalletDigest(id, okxWallet, 0));
        vm.expectRevert(SigilPassSBT.InvalidMLDSAProof.selector);
        sbt.linkWallet(okxWallet, pk, sig);
        other.linkWallet(okxWallet, pk, sig);
    }
}

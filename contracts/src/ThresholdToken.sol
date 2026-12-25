// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {FHESafeMath} from "@openzeppelin/confidential-contracts/utils/FHESafeMath.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @title ThresholdToken
/// @notice An ERC-7984 mock token that counts every transfer inside the token itself. Each sender has
///         an encrypted running total per UTC day. The auditor can decrypt an auditor view that is 0
///         while the sender's daily total is at or below the published limit, and the real daily total
///         once the sender passes the limit.
/// @dev Counting lives in `_update`, which every ERC-7984 transfer path goes through
///      (`confidentialTransfer`, `confidentialTransferFrom`, and the `AndCall` variants), so a plain
///      transfer to the payee is counted like any other. Only transfers between two different accounts
///      count: mints (`from == 0`), burns (`to == 0`) and transfers to oneself do not. The amount counted is the amount actually
///      moved, which is 0 when the sender lacks the balance.
///
///      Totals are stored per sender and per day, so an earlier day stays readable after later
///      payments. The running total saturates at `type(uint64).max` instead of wrapping to 0.
///
///      Mock token only, with an open faucet for local tests. Built on OpenZeppelin Confidential
///      Contracts ERC7984 and FHESafeMath (MIT).
///
///      Limits, stated openly: sender and payee addresses and payment timing stay public; a sender
///      who pays from unlinked wallets gets a separate bucket per wallet; the day is a UTC calendar
///      day bucket, not a rolling 24 hour window. A refund from a payee back to the sender is itself
///      a transfer, so it counts toward the payee's own daily total.
contract ThresholdToken is ERC7984, ZamaMultiChainConfig {
    /// @dev One sender's bucket for one UTC day.
    struct DayBucket {
        euint64 total; // encrypted running total, saturating at uint64 max; never allowed to the auditor
        euint64 auditorView; // encrypted: 0 if total <= dailyLimit, else total; allowed to the auditor
    }

    /// @dev One movement of tokens, as anyone sees it. `from` is 0 for a mint, `to` is 0 for a burn.
    struct Entry {
        address from;
        uint64 day;
        address to;
        euint64 amount; // the amount actually moved; only `from` and `to` may decrypt it
    }

    /// @dev One line of the auditor's work list: this sender made a counted payment on this day.
    struct SenderDay {
        address sender;
        uint64 day;
    }

    /// @notice The account allowed to decrypt auditor views.
    address public immutable auditor;
    /// @notice The published daily limit, in token units. A total equal to the limit is not disclosed.
    uint64 public immutable dailyLimit;

    mapping(address sender => mapping(uint64 day => DayBucket)) private _buckets;
    Entry[] private _entries;
    SenderDay[] private _senderDays;

    /// @notice Emitted for every counted transfer. Carries no amount.
    event PaymentRecorded(address indexed sender, address indexed payee, uint64 indexed day, euint64 auditorView);

    error InvalidConfig();

    constructor(address auditor_, uint64 dailyLimit_) ERC7984("Threshold Mock USD", "tmUSD", "") {
        if (auditor_ == address(0)) revert InvalidConfig();
        auditor = auditor_;
        dailyLimit = dailyLimit_;
    }

    /// @notice Mints a public (plaintext) mock amount to `to`. Open faucet, for local tests only.
    ///         Mints are not counted as payments.
    function mint(address to, uint64 amount) external {
        euint64 minted = _mint(to, FHE.asEuint64(amount));
        FHE.allow(minted, to);
    }

    /// @notice Burns a public (plaintext) mock amount from the caller. Burns are not counted as payments.
    function burn(uint64 amount) external {
        _burn(msg.sender, FHE.asEuint64(amount));
    }

    /// @notice Current UTC day index (days since the Unix epoch).
    function currentDay() public view returns (uint64) {
        return uint64(block.timestamp / 1 days);
    }

    /// @notice The sender's encrypted running total for `day`, or an uninitialized handle if the sender
    ///         made no counted transfer that day. Only this contract and the sender may decrypt it.
    function confidentialTotal(address sender, uint64 day) external view returns (euint64) {
        return _buckets[sender][day].total;
    }

    /// @notice The sender's encrypted auditor view for `day`, or an uninitialized handle if the sender
    ///         made no counted transfer that day. Only this contract and the auditor may decrypt it.
    function auditorView(address sender, uint64 day) external view returns (euint64) {
        return _buckets[sender][day].auditorView;
    }

    /// @notice The newest `count` movements, oldest first, and how many exist in total. Public RPC
    ///         servers limit or refuse searches through old events, so a page reads the history here.
    ///         It holds nothing that the transfer events do not already show.
    function recentEntries(uint256 count) external view returns (uint256 total, Entry[] memory entries) {
        total = _entries.length;
        if (count > total) count = total;
        entries = new Entry[](count);
        for (uint256 i = 0; i < count; ++i) {
            entries[i] = _entries[total - count + i];
        }
    }

    /// @notice The newest `count` sender and day pairs with a counted payment, each pair once, oldest first,
    ///         and how many exist in total. Free mints and burns cannot push a payer out of this list.
    function recentSenderDays(uint256 count) external view returns (uint256 total, SenderDay[] memory pairs) {
        total = _senderDays.length;
        if (count > total) count = total;
        pairs = new SenderDay[](count);
        for (uint256 i = 0; i < count; ++i) {
            pairs[i] = _senderDays[total - count + i];
        }
    }

    /// @dev Moves the tokens, then counts the amount actually moved when both sides are accounts.
    function _update(address from, address to, euint64 amount) internal override returns (euint64 transferred) {
        transferred = super._update(from, to, amount);
        _entries.push(Entry({from: from, day: currentDay(), to: to, amount: transferred}));
        if (from != address(0) && to != address(0) && from != to) {
            _record(from, to, transferred);
        }
    }

    function _record(address sender, address payee, euint64 amount) private {
        uint64 today = currentDay();
        DayBucket storage b = _buckets[sender][today];

        // Start from an encrypted 0, not an empty handle. Otherwise saturatingAdd returns `amount`
        // itself, and the payee, who may decrypt that handle, could read the sender's total.
        bool first = !FHE.isInitialized(b.total);
        if (first) _senderDays.push(SenderDay({sender: sender, day: today}));
        euint64 previous = first ? FHE.asEuint64(0) : b.total;
        euint64 total = FHESafeMath.saturatingAdd(previous, amount);
        ebool overLimit = FHE.gt(total, dailyLimit);
        euint64 view_ = FHE.select(overLimit, total, FHE.asEuint64(0));

        b.total = total;
        b.auditorView = view_;

        FHE.allowThis(total);
        FHE.allow(total, sender);

        FHE.allowThis(view_);
        FHE.allow(view_, auditor);

        emit PaymentRecorded(sender, payee, today, view_);
    }
}

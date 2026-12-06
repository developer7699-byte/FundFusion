// What the deposit watcher can see, and what it has done about it.
//
//   node --env-file=.env scripts/chain-status.mjs
//
// Prints, in order: the addresses the watcher is watching and what each holds
// on chain, how far behind the finalized head its cursor is, and every
// deposit it has credited. A transfer to any address not in the first list is
// invisible to this system by design — the watcher filters transfer logs by
// the addresses it derived, so nothing else is ever scanned.
//
// Throwaway dev utility; not part of the app.
import pg from 'pg'
import {
  createPublicClient,
  http,
  parseAbiItem,
  formatUnits,
  formatEther,
} from 'viem'
import { bscTestnet } from 'viem/chains'

const rpc = process.env.BSC_RPC_HTTP_URL
const usdt = process.env.USDT_CONTRACT_ADDRESS
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const pub = createPublicClient({ chain: bscTestnet, transport: http(rpc) })
const BALANCE_OF = parseAbiItem(
  'function balanceOf(address) view returns (uint256)',
)

const { rows: watched } = await pool.query(
  `SELECT u.email, wa.address, wa.derivation_index
     FROM wallet_address wa
     JOIN wallet_account acc ON acc.id = wa.account_id
     JOIN wallet w ON w.id = acc.wallet_id
     JOIN "user" u ON u.id = w.user_id
    ORDER BY wa.derivation_index`,
)

console.log(`\nToken ${usdt}\n`)
console.log('── Addresses the watcher is watching')
if (watched.length === 0) {
  console.log('  (none — no account has opened its deposit screen yet)')
}
for (const row of watched) {
  const held = await pub.readContract({
    address: usdt,
    abi: [BALANCE_OF],
    functionName: 'balanceOf',
    args: [row.address],
  })
  const bnb = await pub.getBalance({ address: row.address })
  console.log(
    `  [${row.derivation_index}] ${row.email.padEnd(26)} ${row.address}  ` +
      `${formatUnits(held, 18)} USDT · ${formatEther(bnb)} BNB`,
  )
}

const finalized = await pub.getBlock({ blockTag: 'finalized' })
const { rows: cursors } = await pool.query(
  `SELECT n.name, c.last_scanned_block
     FROM chain_cursor c
     JOIN blockchain_network n ON n.id = c.network_id`,
)
console.log('\n── Where the watcher has read up to')
console.log(`  finalized head   ${finalized.number}`)
if (cursors.length === 0) {
  console.log('  cursor           (none yet — the watcher has not run)')
}
for (const row of cursors) {
  const lag = finalized.number - BigInt(row.last_scanned_block)
  console.log(
    `  cursor (${row.name})  ${row.last_scanned_block}   lag ${lag} block(s)`,
  )
}

const { rows: deposits } = await pool.query(
  `SELECT d.tx_hash, d.amount, d.status, d.created_at
     FROM deposit d ORDER BY d.created_at DESC LIMIT 10`,
)
console.log('\n── Deposits credited (newest first)')
if (deposits.length === 0) console.log('  (none)')
for (const row of deposits) {
  console.log(
    `  ${row.amount} USDT  ${row.status.padEnd(10)} ${row.tx_hash}`,
  )
}

const { rows: entries } = await pool.query(
  `SELECT count(*)::int AS n FROM ledger_entry`,
)
console.log(`\n── Ledger entries: ${entries[0].n}`)
console.log(
  '\nA transfer to any address not listed above is invisible to the watcher.\n',
)

await pool.end()

// NFTs By Contract (GET /v3/:apiKey/getNFTsForContract)
import fs from 'node:fs';
import path from 'node:path';
const ALCHEMY_API_KEY = 'alcht_nBWSHCYRIPsPiNwo62fCG944xFWE15';
const CONTRACT_ADDRESS = '0x25e19d06d18fb7d0cf421af1772491ec68ef2f9b';

const getNFTsForContractPage = async (pageKey) => {
  const base = `https://abstract-mainnet.g.alchemy.com/nft/v3/${ALCHEMY_API_KEY}/getNFTsForContract`;
  const url = new URL(base);
  url.searchParams.set('contractAddress', CONTRACT_ADDRESS);
  if (pageKey) url.searchParams.set('pageKey', pageKey);
  const response = await fetch(url, { method: 'GET', headers: {} });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  return response.json();
};

const getAllTokenIds = async () => {
  const tokenIds = [];
  let pageKey;
  do {
    const page = await getNFTsForContractPage(pageKey);
    const ids = (page?.nfts || []).map((n) => n.tokenId || n?.id?.tokenId).filter(Boolean);
    tokenIds.push(...ids);
    pageKey = page?.pageKey || page?.nextToken || null;
  } while (pageKey);
  return tokenIds;
};

const getOwnersForToken = async (tokenId) => {
  const url = new URL(`https://abstract-mainnet.g.alchemy.com/nft/v2/${ALCHEMY_API_KEY}/getOwnersForToken`);
  url.searchParams.set('contractAddress', CONTRACT_ADDRESS);
  url.searchParams.set('tokenId', String(tokenId));
  const response = await fetch(url, { method: 'GET', headers: {} });
  if (!response.ok) {
    throw new Error(`Owners HTTP ${response.status} ${response.statusText} for tokenId ${tokenId}`);
  }
  return response.json();
};

const withConcurrency = async (items, limit, worker) => {
  const results = new Array(items.length);
  let index = 0;
  const runners = new Array(Math.min(limit, items.length)).fill(null).map(async () => {
    while (index < items.length) {
      const current = index++;
      try {
        results[current] = await worker(items[current], current);
      } catch (e) {
        results[current] = { error: e?.message || String(e) };
      }
    }
  });
  await Promise.all(runners);
  return results;
};

const listHoldersWithTokens = async () => {
  try {
    const tokenIds = await getAllTokenIds();

    const ownersResponses = await withConcurrency(tokenIds, 5, async (tokenId) => {
      const body = await getOwnersForToken(tokenId);
      const owners = body?.owners || body?.ownerAddresses || [];
      return { tokenId, owners };
    });

    const holderToTokenIds = {};
    for (const entry of ownersResponses) {
      if (!entry || entry.error) continue;
      for (const owner of entry.owners) {
        if (!holderToTokenIds[owner]) holderToTokenIds[owner] = [];
        holderToTokenIds[owner].push(entry.tokenId);
      }
    }

    console.log({ holders: holderToTokenIds });

    // Presale distribution
    const totalPoolTokens = 5_000_000; // 0.5% of 1,000,000,000
    const totalNftCount = Object.values(holderToTokenIds).reduce((acc, ids) => acc + ids.length, 0);
    const perNftAmount = totalNftCount > 0 ? totalPoolTokens / totalNftCount : 0;

    const rows = Object.entries(holderToTokenIds).map(([address, ids]) => {
      const numNfts = ids.length;
      const allocation = Math.floor(perNftAmount * numNfts);
      return { address, numNfts, allocation };
    });

    // Sort by largest allocation first
    rows.sort((a, b) => b.allocation - a.allocation || b.numNfts - a.numNfts);

    // Build CSV
    const header = 'wallet_address,num_nfts,allocation_tokens';
    const csvLines = [header, ...rows.map(r => `${r.address},${r.numNfts},${r.allocation}`)];
    const csv = csvLines.join('\n');
    const outPath = path.join(process.cwd(), 'distribution.csv');
    fs.writeFileSync(outPath, csv, 'utf8');
    console.log(`Wrote CSV: ${outPath}`);

    return holderToTokenIds;
  } catch (error) {
    console.error('Error:', error.message);
  }
};

// Run it
listHoldersWithTokens();
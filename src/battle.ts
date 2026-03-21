import type { CombatCard } from './cards';

export const MAX_VISIBLE_HAND_SIZE = 4;
export const MAX_BATTLE_ENERGY = 10;
export const STARTING_BATTLE_ENERGY = 5;

const ENERGY_REGEN_PER_MS = 1 / 2000;
const MAX_BATTLE_LOG_ITEMS = 5;

export type BattleCooldownEntry = {
    cardId: string;
    readyAt: number;
};

export type BattleSession = {
    deckCardIds: string[];
    handCardIds: string[];
    reserveCardIds: string[];
    cooldownEntries: BattleCooldownEntry[];
    energy: number;
    lastUpdatedAt: number;
    battleLog: string[];
};

type CardLookup = Map<string, CombatCard>;

const getCard = (cardId: string, cardMap: CardLookup) => {
    const card = cardMap.get(cardId);

    if (!card) {
        throw new Error(`Card ${cardId} is missing from the card map.`);
    }

    return card;
};

const getDeckOrderIndex = (cardId: string, deckCardIds: string[]) => {
    const index = deckCardIds.indexOf(cardId);

    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
};

const removeCardId = (cardIds: string[], cardId: string) => {
    return cardIds.filter((currentCardId) => currentCardId !== cardId);
};

const countTypes = (cardIds: string[], cardMap: CardLookup) => {
    return cardIds.reduce(
        (counts, cardId) => {
            const card = getCard(cardId, cardMap);

            counts[card.type] += 1;

            return counts;
        },
        { payload: 0, modifier: 0 }
    );
};

const hasType = (cardIds: string[], type: CombatCard['type'], cardMap: CardLookup) => {
    return cardIds.some((cardId) => getCard(cardId, cardMap).type === type);
};

const sortByDeckOrder = (cardIds: string[], deckCardIds: string[]) => {
    return [...cardIds].sort((leftCardId, rightCardId) => {
        return getDeckOrderIndex(leftCardId, deckCardIds) - getDeckOrderIndex(rightCardId, deckCardIds);
    });
};

const getRecycleCooldownMs = (card: CombatCard) => {
    return 2500 + (card.energy * 350);
};

const getCandidateScore = (
    candidateId: string,
    handCardIds: string[],
    reserveCardIds: string[],
    energy: number,
    cardMap: CardLookup
) => {
    const candidateCard = getCard(candidateId, cardMap);
    const handCounts = countTypes(handCardIds, cardMap);
    const reserveCounts = countTypes(reserveCardIds, cardMap);

    let score = 0;

    if (handCounts.payload === 0 && reserveCounts.payload > 0 && candidateCard.type === 'payload') {
        score += 1000;
    }

    if (handCounts.modifier === 0 && reserveCounts.modifier > 0 && candidateCard.type === 'modifier') {
        score += 1000;
    }

    if (handCounts.payload > handCounts.modifier && candidateCard.type === 'modifier') {
        score += 120;
    }

    if (handCounts.modifier > handCounts.payload && candidateCard.type === 'payload') {
        score += 120;
    }

    if (candidateCard.energy <= energy) {
        score += 80;
    } else {
        score -= (candidateCard.energy - energy) * 25;
    }

    score += Math.max(0, 50 - (candidateCard.energy * 10));

    return score;
};

const selectBestCardId = (
    candidateIds: string[],
    handCardIds: string[],
    reserveCardIds: string[],
    energy: number,
    deckCardIds: string[],
    cardMap: CardLookup
) => {
    if (candidateIds.length === 0) {
        return null;
    }

    return [...candidateIds].sort((leftCardId, rightCardId) => {
        const scoreDifference = getCandidateScore(rightCardId, handCardIds, reserveCardIds, energy, cardMap)
            - getCandidateScore(leftCardId, handCardIds, reserveCardIds, energy, cardMap);

        if (scoreDifference !== 0) {
            return scoreDifference;
        }

        const energyDifference = getCard(leftCardId, cardMap).energy - getCard(rightCardId, cardMap).energy;

        if (energyDifference !== 0) {
            return energyDifference;
        }

        return getDeckOrderIndex(leftCardId, deckCardIds) - getDeckOrderIndex(rightCardId, deckCardIds);
    })[0];
};

const refillHand = (session: BattleSession, cardMap: CardLookup) => {
    let updatedSession = { ...session };

    while (updatedSession.handCardIds.length < MAX_VISIBLE_HAND_SIZE && updatedSession.reserveCardIds.length > 0) {
        const nextCardId = selectBestCardId(
            updatedSession.reserveCardIds,
            updatedSession.handCardIds,
            updatedSession.reserveCardIds,
            updatedSession.energy,
            updatedSession.deckCardIds,
            cardMap
        );

        if (nextCardId === null) {
            break;
        }

        updatedSession = {
            ...updatedSession,
            handCardIds: [...updatedSession.handCardIds, nextCardId],
            reserveCardIds: removeCardId(updatedSession.reserveCardIds, nextCardId)
        };
    }

    return updatedSession;
};

export const createBattleSession = (deckCardIds: string[], now: number, cardMap: CardLookup): BattleSession => {
    const uniqueDeckCardIds = deckCardIds.filter((cardId, index) => deckCardIds.indexOf(cardId) === index);

    let openingHandCardIds: string[] = [];
    let remainingCardIds = [...uniqueDeckCardIds];

    if (hasType(remainingCardIds, 'payload', cardMap) && hasType(remainingCardIds, 'modifier', cardMap)) {
        const openingPayloadId = selectBestCardId(
            remainingCardIds.filter((cardId) => getCard(cardId, cardMap).type === 'payload'),
            openingHandCardIds,
            remainingCardIds,
            STARTING_BATTLE_ENERGY,
            uniqueDeckCardIds,
            cardMap
        );

        if (openingPayloadId !== null) {
            openingHandCardIds = [...openingHandCardIds, openingPayloadId];
            remainingCardIds = removeCardId(remainingCardIds, openingPayloadId);
        }

        const openingModifierId = selectBestCardId(
            remainingCardIds.filter((cardId) => getCard(cardId, cardMap).type === 'modifier'),
            openingHandCardIds,
            remainingCardIds,
            STARTING_BATTLE_ENERGY,
            uniqueDeckCardIds,
            cardMap
        );

        if (openingModifierId !== null) {
            openingHandCardIds = [...openingHandCardIds, openingModifierId];
            remainingCardIds = removeCardId(remainingCardIds, openingModifierId);
        }
    }

    const baseSession: BattleSession = {
        deckCardIds: uniqueDeckCardIds,
        handCardIds: openingHandCardIds,
        reserveCardIds: remainingCardIds,
        cooldownEntries: [],
        energy: STARTING_BATTLE_ENERGY,
        lastUpdatedAt: now,
        battleLog: ['Battle started.']
    };

    return refillHand(baseSession, cardMap);
};

export const advanceBattleSession = (session: BattleSession, now: number, cardMap: CardLookup): BattleSession => {
    const safeNow = Math.max(now, session.lastUpdatedAt);
    const elapsedMs = safeNow - session.lastUpdatedAt;

    let updatedSession: BattleSession = {
        ...session,
        energy: Math.min(MAX_BATTLE_ENERGY, session.energy + (elapsedMs * ENERGY_REGEN_PER_MS)),
        lastUpdatedAt: safeNow
    };

    const readyEntries = updatedSession.cooldownEntries.filter((entry) => entry.readyAt <= safeNow);

    if (readyEntries.length > 0) {
        updatedSession = {
            ...updatedSession,
            reserveCardIds: sortByDeckOrder(
                [...updatedSession.reserveCardIds, ...readyEntries.map((entry) => entry.cardId)],
                updatedSession.deckCardIds
            ),
            cooldownEntries: updatedSession.cooldownEntries.filter((entry) => entry.readyAt > safeNow)
        };
    }

    return refillHand(updatedSession, cardMap);
};

export const playBattleCard = (
    session: BattleSession,
    cardId: string,
    now: number,
    cardMap: CardLookup
): BattleSession => {
    const advancedSession = advanceBattleSession(session, now, cardMap);

    if (!advancedSession.handCardIds.includes(cardId)) {
        return advancedSession;
    }

    const card = getCard(cardId, cardMap);

    if (advancedSession.energy < card.energy) {
        return advancedSession;
    }

    const updatedSession: BattleSession = {
        ...advancedSession,
        handCardIds: removeCardId(advancedSession.handCardIds, cardId),
        cooldownEntries: [...advancedSession.cooldownEntries, {
            cardId,
            readyAt: now + getRecycleCooldownMs(card)
        }].sort((leftEntry, rightEntry) => leftEntry.readyAt - rightEntry.readyAt),
        energy: Math.max(0, advancedSession.energy - card.energy),
        lastUpdatedAt: now,
        battleLog: [`Played ${card.name} for ${card.energy} energy.`, ...advancedSession.battleLog].slice(0, MAX_BATTLE_LOG_ITEMS)
    };

    return refillHand(updatedSession, cardMap);
};

export const playBattleCards = (
    session: BattleSession,
    cardIds: string[],
    now: number,
    cardMap: CardLookup
): BattleSession => {
    const advancedSession = advanceBattleSession(session, now, cardMap);
    const uniqueCardIds = cardIds.filter((cardId, index) => cardIds.indexOf(cardId) === index);
    const playableCardIds = uniqueCardIds.filter((cardId) => advancedSession.handCardIds.includes(cardId));

    if (playableCardIds.length === 0) {
        return advancedSession;
    }

    const totalEnergyCost = playableCardIds.reduce((sum, cardId) => {
        return sum + getCard(cardId, cardMap).energy;
    }, 0);

    if (advancedSession.energy < totalEnergyCost) {
        return advancedSession;
    }

    const updatedSession: BattleSession = {
        ...advancedSession,
        handCardIds: advancedSession.handCardIds.filter((cardId) => !playableCardIds.includes(cardId)),
        cooldownEntries: [
            ...advancedSession.cooldownEntries,
            ...playableCardIds.map((cardId) => {
                const card = getCard(cardId, cardMap);

                return {
                    cardId,
                    readyAt: now + getRecycleCooldownMs(card)
                };
            })
        ].sort((leftEntry, rightEntry) => leftEntry.readyAt - rightEntry.readyAt),
        energy: Math.max(0, advancedSession.energy - totalEnergyCost),
        lastUpdatedAt: now,
        battleLog: [
            `Played ${playableCardIds.length} card${playableCardIds.length === 1 ? '' : 's'} for ${totalEnergyCost} energy.`,
            ...advancedSession.battleLog
        ].slice(0, MAX_BATTLE_LOG_ITEMS)
    };

    return refillHand(updatedSession, cardMap);
};

export const getNextReserveReadyInMs = (session: BattleSession, now: number) => {
    if (session.cooldownEntries.length === 0) {
        return null;
    }

    return Math.max(0, Math.min(...session.cooldownEntries.map((entry) => entry.readyAt - now)));
};

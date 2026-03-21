import type { CombatCard } from './cards';

export const MAX_VISIBLE_HAND_SIZE = 4;
export const MAX_BATTLE_ENERGY = 10;
export const STARTING_BATTLE_ENERGY = 5;

const MAX_BATTLE_LOG_ITEMS = 5;
const SINGLE_ELIXIR_PER_MS = 1 / 2800;
const DOUBLE_ELIXIR_PER_MS = 1 / 1400;
const TRIPLE_ELIXIR_PER_MS = 1 / 900;

export type ElixirPhaseKey = 'single' | 'double' | 'double-overtime' | 'triple';

export type ElixirPhase = {
    key: ElixirPhaseKey;
    label: string;
    energyPerMs: number;
    refillDelayMs: number;
};

export type BattleSession = {
    deckOrderCardIds: string[];
    payloadHandCardId: string | null;
    supportHandCardIds: string[];
    nextCardId: string | null;
    cycleQueueCardIds: string[];
    pendingRefillCount: number;
    nextRefillAt: number | null;
    energy: number;
    battleStartedAt: number;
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

const isPayloadCard = (cardId: string, cardMap: CardLookup) => {
    return getCard(cardId, cardMap).type === 'payload';
};

const createShuffledDeckOrder = (deckCardIds: string[]) => {
    const uniqueDeckCardIds = deckCardIds.filter((cardId, index) => deckCardIds.indexOf(cardId) === index);
    const shuffledCardIds = [...uniqueDeckCardIds];

    for (let index = shuffledCardIds.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(Math.random() * (index + 1));
        const currentCardId = shuffledCardIds[index];

        shuffledCardIds[index] = shuffledCardIds[swapIndex];
        shuffledCardIds[swapIndex] = currentCardId;
    }

    return shuffledCardIds;
};

const getElapsedBattleMs = (session: BattleSession, now: number) => {
    return Math.max(0, now - session.battleStartedAt);
};

const getPhaseForElapsedMs = (elapsedBattleMs: number): ElixirPhase => {
    if (elapsedBattleMs < 120000) {
        return {
            key: 'single',
            label: 'Single Elixir',
            energyPerMs: SINGLE_ELIXIR_PER_MS,
            refillDelayMs: 2000
        };
    }

    if (elapsedBattleMs < 180000) {
        return {
            key: 'double',
            label: 'Double Elixir',
            energyPerMs: DOUBLE_ELIXIR_PER_MS,
            refillDelayMs: 1000
        };
    }

    if (elapsedBattleMs < 240000) {
        return {
            key: 'double-overtime',
            label: 'Double Overtime',
            energyPerMs: DOUBLE_ELIXIR_PER_MS,
            refillDelayMs: 1000
        };
    }

    return {
        key: 'triple',
        label: 'Triple Elixir',
        energyPerMs: TRIPLE_ELIXIR_PER_MS,
        refillDelayMs: 500
    };
};

const getNextPhaseBoundaryOffset = (elapsedBattleMs: number) => {
    if (elapsedBattleMs < 120000) {
        return 120000;
    }

    if (elapsedBattleMs < 180000) {
        return 180000;
    }

    if (elapsedBattleMs < 240000) {
        return 240000;
    }

    return null;
};

const getGeneratedEnergy = (battleStartedAt: number, startTime: number, endTime: number) => {
    let generatedEnergy = 0;
    let currentTime = startTime;

    while (currentTime < endTime) {
        const elapsedBattleMs = Math.max(0, currentTime - battleStartedAt);
        const phase = getPhaseForElapsedMs(elapsedBattleMs);
        const nextBoundaryOffset = getNextPhaseBoundaryOffset(elapsedBattleMs);
        const nextBoundaryTime = nextBoundaryOffset === null
            ? endTime
            : Math.min(endTime, battleStartedAt + nextBoundaryOffset);

        generatedEnergy += (nextBoundaryTime - currentTime) * phase.energyPerMs;
        currentTime = nextBoundaryTime;
    }

    return generatedEnergy;
};

const drawVisibleNextCard = (session: BattleSession): BattleSession => {
    if (session.nextCardId === null) {
        return session;
    }

    const nextQueueCardIds = [...session.cycleQueueCardIds];
    const promotedNextCardId = nextQueueCardIds.shift() ?? null;

    return {
        ...session,
        supportHandCardIds: [...session.supportHandCardIds, session.nextCardId],
        nextCardId: promotedNextCardId,
        cycleQueueCardIds: nextQueueCardIds
    };
};

const pullPayloadIntoDedicatedSlot = (session: BattleSession, cardMap: CardLookup): BattleSession => {
    if (session.payloadHandCardId !== null) {
        return session;
    }

    if (session.nextCardId !== null && isPayloadCard(session.nextCardId, cardMap)) {
        const nextQueueCardIds = [...session.cycleQueueCardIds];

        return {
            ...session,
            payloadHandCardId: session.nextCardId,
            nextCardId: nextQueueCardIds.shift() ?? null,
            cycleQueueCardIds: nextQueueCardIds
        };
    }

    const payloadQueueIndex = session.cycleQueueCardIds.findIndex((cardId) => isPayloadCard(cardId, cardMap));

    if (payloadQueueIndex === -1) {
        return session;
    }

    const nextQueueCardIds = [...session.cycleQueueCardIds];
    const [payloadCardId] = nextQueueCardIds.splice(payloadQueueIndex, 1);

    return {
        ...session,
        payloadHandCardId: payloadCardId ?? null,
        cycleQueueCardIds: nextQueueCardIds
    };
};

const fillSupportHand = (session: BattleSession): BattleSession => {
    let updatedSession = { ...session };

    while (updatedSession.supportHandCardIds.length < MAX_VISIBLE_HAND_SIZE - 1 && updatedSession.nextCardId !== null) {
        updatedSession = drawVisibleNextCard(updatedSession);
    }

    return updatedSession;
};

export const ensurePayloadVisible = (session: BattleSession, cardMap: CardLookup): BattleSession => {
    return fillSupportHand(pullPayloadIntoDedicatedSlot(session, cardMap));
};

export const getVisibleHandCardIds = (session: BattleSession) => {
    return [
        session.payloadHandCardId,
        ...session.supportHandCardIds
    ].filter((cardId): cardId is string => cardId !== null);
};

const scheduleNextRefill = (session: BattleSession, refillFromTime: number) => {
    if (session.pendingRefillCount <= 0) {
        return {
            ...session,
            pendingRefillCount: 0,
            nextRefillAt: null
        };
    }

    return {
        ...session,
        nextRefillAt: refillFromTime + getPhaseForElapsedMs(Math.max(0, refillFromTime - session.battleStartedAt)).refillDelayMs
    };
};

export const getCurrentElixirPhase = (session: BattleSession, now: number) => {
    return getPhaseForElapsedMs(getElapsedBattleMs(session, now));
};

export const getRefillDelayMs = (session: BattleSession, now: number) => {
    return getCurrentElixirPhase(session, now).refillDelayMs;
};

export const createBattleSession = (deckCardIds: string[], now: number, _cardMap: CardLookup): BattleSession => {
    const deckOrderCardIds = createShuffledDeckOrder(deckCardIds);
    const baseSession: BattleSession = {
        deckOrderCardIds,
        payloadHandCardId: null,
        supportHandCardIds: [],
        nextCardId: deckOrderCardIds[0] ?? null,
        cycleQueueCardIds: deckOrderCardIds.slice(1),
        pendingRefillCount: 0,
        nextRefillAt: null,
        energy: STARTING_BATTLE_ENERGY,
        battleStartedAt: now,
        lastUpdatedAt: now,
        battleLog: ['Battle started.']
    };

    return ensurePayloadVisible(baseSession, _cardMap);
};

export const advanceBattleSession = (session: BattleSession, now: number, cardMap: CardLookup): BattleSession => {
    const safeNow = Math.max(now, session.lastUpdatedAt);

    let updatedSession: BattleSession = {
        ...session,
        energy: Math.min(
            MAX_BATTLE_ENERGY,
            session.energy + getGeneratedEnergy(session.battleStartedAt, session.lastUpdatedAt, safeNow)
        ),
        lastUpdatedAt: safeNow
    };

    while (updatedSession.pendingRefillCount > 0 && updatedSession.nextRefillAt !== null && updatedSession.nextRefillAt <= safeNow) {
        const refillAt = updatedSession.nextRefillAt;
        const refilledSession = fillSupportHand(updatedSession);

        updatedSession = {
            ...refilledSession,
            pendingRefillCount: Math.max(0, refilledSession.pendingRefillCount - 1),
            nextRefillAt: null
        };

        updatedSession = scheduleNextRefill(updatedSession, refillAt);
    }

    return ensurePayloadVisible(updatedSession, cardMap);
};

export const playBattleCards = (
    session: BattleSession,
    cardIds: string[],
    targetLabel: string | null,
    now: number,
    cardMap: CardLookup
): BattleSession => {
    const advancedSession = advanceBattleSession(session, now, cardMap);
    const orderedPlayableCardIds = cardIds.filter((cardId, index) => {
        return cardIds.indexOf(cardId) === index && getVisibleHandCardIds(advancedSession).includes(cardId);
    });

    if (orderedPlayableCardIds.length === 0) {
        return advancedSession;
    }

    const totalEnergyCost = orderedPlayableCardIds.reduce((sum, cardId) => {
        return sum + getCard(cardId, cardMap).energy;
    }, 0);

    if (advancedSession.energy < totalEnergyCost) {
        return advancedSession;
    }

    let updatedSession: BattleSession = {
        ...advancedSession,
        payloadHandCardId: orderedPlayableCardIds.includes(advancedSession.payloadHandCardId ?? '')
            ? null
            : advancedSession.payloadHandCardId,
        supportHandCardIds: advancedSession.supportHandCardIds.filter((cardId) => !orderedPlayableCardIds.includes(cardId)),
        cycleQueueCardIds: [...advancedSession.cycleQueueCardIds, ...orderedPlayableCardIds],
        energy: Math.max(0, advancedSession.energy - totalEnergyCost),
        lastUpdatedAt: now,
        battleLog: [
            `Played ${orderedPlayableCardIds.length} card${orderedPlayableCardIds.length === 1 ? '' : 's'} for ${totalEnergyCost} energy${targetLabel ? ` at ${targetLabel}` : ''}.`,
            ...advancedSession.battleLog
        ].slice(0, MAX_BATTLE_LOG_ITEMS)
    };

    updatedSession = ensurePayloadVisible(updatedSession, cardMap);

    const additionalPendingRefills = Math.max(0, orderedPlayableCardIds.length - 1);

    updatedSession = {
        ...updatedSession,
        pendingRefillCount: updatedSession.pendingRefillCount + additionalPendingRefills
    };

    if (updatedSession.nextRefillAt === null && updatedSession.pendingRefillCount > 0) {
        updatedSession = scheduleNextRefill(updatedSession, now);
    }

    return updatedSession;
};

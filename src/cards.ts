import cardsJson from '../cards.json';

type CardTags = string[];

type CardEffect = {
    type: string;
    value?: number;
};

type CardModifier = {
    type: string;
    value?: number;
    duration?: number;
    times?: number;
    min?: number;
    max?: number;
};

type BaseCard = {
    id: string;
    name: string;
    domain: string;
    type: 'payload' | 'modifier';
    energy: number;
    tags: CardTags;
};

export type PayloadCard = BaseCard & {
    type: 'payload';
    effect: CardEffect;
};

export type ModifierCard = BaseCard & {
    type: 'modifier';
    modifier: CardModifier;
};

export type CombatCard = PayloadCard | ModifierCard;

type CardLibrary = {
    cards: CombatCard[];
};

const cardLibrary = cardsJson as CardLibrary;

export const combatCards = cardLibrary.cards;
export const combatCardMap = new Map(combatCards.map((card) => [card.id, card]));
export const classDomains = Array.from(
    new Set(
        combatCards
            .map((card) => card.domain)
            .filter((domain) => domain !== 'all')
    )
).sort();

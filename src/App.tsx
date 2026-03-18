import type { DragEvent } from 'react';
import { useEffect, useState } from 'react';

type CombatCard = {
    id: string;
    name: string;
    energy: number;
    kind: 'attack' | 'passive';
};

type SlotId = 'attack-1' | 'attack-2';

const combatCards: CombatCard[] = [
    { id: 'card-1', name: 'Card 1 Name', energy: 2, kind: 'attack' },
    { id: 'card-2', name: 'Card 2 Name', energy: 2, kind: 'attack' },
    { id: 'card-3', name: 'Card 3 Name', energy: 2, kind: 'attack' },
    { id: 'card-4', name: 'Card 4 Name', energy: 2, kind: 'passive' }
];

const progressStats = [
    { label: 'Health', current: 100, max: 100, toneClass: 'bg-emerald-500' },
    { label: 'Shields', current: 80, max: 80, toneClass: 'bg-sky-500' },
    { label: 'Energy', current: 4, max: 10, toneClass: 'bg-amber-400' }
];

const formatTime = (elapsedSeconds: number) => {
    const minutes = Math.floor(elapsedSeconds / 60);
    const seconds = elapsedSeconds % 60;

    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

function App()
{
    const [elapsedSeconds, setElapsedSeconds] = useState(0);
    const [attackSlots, setAttackSlots] = useState<Record<SlotId, string | null>>({
        'attack-1': null,
        'attack-2': null
    });
    const [passiveSlotCardId, setPassiveSlotCardId] = useState<string | null>(null);

    useEffect(() => {
        const timerId = window.setInterval(() => {
            setElapsedSeconds((currentTime) => currentTime + 1);
        }, 1000);

        return () => {
            window.clearInterval(timerId);
        };
    }, []);

    const handleDragStart = (event: DragEvent<HTMLButtonElement>, cardId: string) => {
        event.dataTransfer.setData('text/plain', cardId);
        event.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
    };

    const getCardById = (cardId: string | null) => {
        return combatCards.find((card) => card.id === cardId) ?? null;
    };
    const passiveSlotCard = getCardById(passiveSlotCardId);

    const assignAttackCard = (slotId: SlotId, cardId: string) => {
        setAttackSlots((currentSlots) => ({
            ...currentSlots,
            [slotId]: cardId
        }));
    };

    const assignPassiveCard = (cardId: string) => {
        setPassiveSlotCardId(cardId);
    };

    const handleAttackDrop = (event: DragEvent<HTMLElement>, slotId: SlotId) => {
        event.preventDefault();
        const cardId = event.dataTransfer.getData('text/plain');

        if (getCardById(cardId)) {
            assignAttackCard(slotId, cardId);
        }
    };

    const handlePassiveDrop = (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        const cardId = event.dataTransfer.getData('text/plain');

        if (getCardById(cardId)) {
            assignPassiveCard(cardId);
        }
    };

    const handleAttack = () => {
        setAttackSlots({
            'attack-1': null,
            'attack-2': null
        });
    };

    return (
        <div id="app" className="min-h-screen bg-neutral-100 text-black">
            <div className="flex min-h-screen w-full">
                <div className="flex min-h-screen w-full flex-col justify-between overflow-hidden border-[3px] border-black bg-white p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-4">
                        <div className="flex w-full max-w-[300px] flex-col gap-2.5">
                            {progressStats.map((stat) => {
                                const width = `${(stat.current / stat.max) * 100}%`;

                                return (
                                    <div key={stat.label} className="border-[3px] border-black bg-white px-3 py-2.5">
                                        <div className="mb-1.5 flex items-center justify-between text-sm font-semibold sm:text-lg">
                                            <span>{stat.label}</span>
                                            <span>{stat.current}/{stat.max}</span>
                                        </div>
                                        <div className="h-2.5 border-2 border-black bg-white">
                                            <div className={`h-full ${stat.toneClass}`} style={{ width }} />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="min-w-[110px] border-[3px] border-black bg-white px-3 py-2 text-center text-2xl font-semibold sm:min-w-[140px] sm:text-4xl">
                            {formatTime(elapsedSeconds)}
                        </div>
                    </div>

                    <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-3.5">
                            {combatCards.map((card) => {
                                return (
                                    <button
                                        key={card.id}
                                        type="button"
                                        draggable
                                        onDragStart={(event) => handleDragStart(event, card.id)}
                                        className="flex h-40 w-full min-w-0 flex-col justify-between border-[3px] border-black bg-white px-3 py-3 text-left sm:h-48 sm:w-40"
                                    >
                                        <span className="text-lg font-semibold">{card.energy} Energy</span>
                                        <span className="text-xs font-semibold uppercase tracking-[0.2em]">{card.kind}</span>
                                        <span className="text-center text-xl font-semibold leading-tight sm:text-2xl">{card.name}</span>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="ml-auto flex w-full max-w-[500px] items-stretch gap-3">
                                <div
                                    onDragOver={handleDragOver}
                                    onDrop={handlePassiveDrop}
                                    className={`flex h-40 w-full items-center justify-center border-[3px] border-black bg-white px-3 text-center text-lg font-semibold sm:h-48 sm:w-40 sm:text-xl ${
                                        passiveSlotCardId ? 'opacity-45' : 'opacity-100'
                                    }`}
                                >
                                    {passiveSlotCard ? (
                                        <div className="flex flex-col items-center justify-center gap-2">
                                            <span className="text-base font-semibold sm:text-lg">{passiveSlotCard.energy} Energy</span>
                                            <span className="text-xs font-semibold uppercase tracking-[0.2em]">{passiveSlotCard.kind}</span>
                                            <span>{passiveSlotCard.name}</span>
                                        </div>
                                    ) : (
                                        'Card Passive Slot 1'
                                    )}
                                </div>

                                <div className="flex h-40 flex-1 flex-col gap-3 sm:h-48">
                                    <div className="grid min-h-0 flex-1 grid-cols-2 gap-3">
                                        <div
                                            onDragOver={handleDragOver}
                                            onDrop={(event) => handleAttackDrop(event, 'attack-1')}
                                            className="flex h-full items-center justify-center border-[3px] border-black bg-white px-3 text-center text-lg font-semibold sm:text-xl"
                                        >
                                            {getCardById(attackSlots['attack-1'])?.name ?? 'Card Attack Slot 1'}
                                        </div>

                                        <div
                                            onDragOver={handleDragOver}
                                            onDrop={(event) => handleAttackDrop(event, 'attack-2')}
                                            className="flex h-full items-center justify-center border-[3px] border-black bg-white px-3 text-center text-lg font-semibold sm:text-xl"
                                        >
                                            {getCardById(attackSlots['attack-2'])?.name ?? 'Card Attack Slot 2'}
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={handleAttack}
                                        className="col-span-2 h-9 border-[3px] border-black bg-white text-xl font-semibold sm:h-12"
                                    >
                                        Attack
                                    </button>
                                </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default App;

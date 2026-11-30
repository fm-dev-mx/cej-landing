'use client';

import { useEffect, useState } from 'react';
import { useCejStore } from '@/store/useCejStore';
import styles from './FeedbackToast.module.scss';

export default function FeedbackToast() {
    const isDrawerOpen = useCejStore(s => s.isDrawerOpen);
    const cart = useCejStore(s => s.cart);

    // Show the toast when the drawer opens with items, or when the item count changes while it is open
    // (for MVP simplicity, we assume that is an add action). It hides itself after 3 seconds.
    const active = isDrawerOpen && cart.length > 0;
    const showKey = active ? cart.length : null;
    const [prevKey, setPrevKey] = useState(showKey);
    const [expired, setExpired] = useState(false);

    // Reset during render when the trigger changes, so reopening the drawer shows the toast again.
    if (prevKey !== showKey) {
        setPrevKey(showKey);
        setExpired(false);
    }

    useEffect(() => {
        if (showKey === null) return;
        const timer = setTimeout(() => setExpired(true), 3000);
        return () => clearTimeout(timer);
    }, [showKey]);

    if (showKey === null || expired) return null;

    return (
        <div className={styles.toast} role="status">
            <span className={styles.icon}>✅</span>
            <div className={styles.content}>
                <p className={styles.title}>Agregado al pedido</p>
                <p className={styles.subtitle}>Tu cálculo se guardó correctamente.</p>
            </div>
        </div>
    );
}

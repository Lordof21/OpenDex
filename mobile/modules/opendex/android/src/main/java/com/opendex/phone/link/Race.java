package com.opendex.phone.link;

/**
 * The PC takes the last connection that a phone completes and ends the one before. So when the phone comes over the cable
 * and over the network at once, only one of the two may complete its handshake: this is asked before the last step. The
 * cable goes first; the network waits a moment for it, and until its end once it has gone.
 */
final class Race {
    private final long patienceMs;
    private boolean cableGoes;
    private boolean airGoes;
    private boolean cableOver;
    private boolean cableWon;

    Race(long patienceMs) {
        this.patienceMs = patienceMs;
    }

    synchronized boolean cableMay() {
        cableGoes = !airGoes;
        return cableGoes;
    }

    /** The cable has led to the PC, or to nobody. */
    synchronized void cableEnded(boolean won) {
        cableOver = true;
        cableWon = won;
        notifyAll();
    }

    synchronized boolean airMay() {
        long until = System.nanoTime() + patienceMs * 1_000_000;
        try {
            while (!cableOver) {
                long left = (until - System.nanoTime()) / 1_000_000;
                if (cableGoes) wait();              // its own timeout ends it
                else if (left > 0) wait(left);
                else break;
            }
        } catch (InterruptedException leaving) {
            Thread.currentThread().interrupt();
            return false;
        }
        airGoes = !cableWon;
        return airGoes;
    }
}

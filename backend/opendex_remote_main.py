"""Entry point of the packaged remote control process (build_remote.py compiles THIS file): a frozen program has no `-m` that would
tell it which package it belongs to, see opendex_backend.py."""
import sys

from opendex_remote.__main__ import main

if __name__ == "__main__":
    sys.exit(main())

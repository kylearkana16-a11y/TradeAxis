"""Entry point of the frozen app (PyInstaller)."""
import multiprocessing
import sys

if __name__ == "__main__":
    multiprocessing.freeze_support()  # worker and probe processes start this executable again
    from tradeaxis_connector.app import main

    sys.exit(main())

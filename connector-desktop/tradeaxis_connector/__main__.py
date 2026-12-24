import multiprocessing
import sys

if __name__ == "__main__":
    multiprocessing.freeze_support()  # worker and probe processes of the frozen app
    from tradeaxis_connector.app import main

    sys.exit(main())

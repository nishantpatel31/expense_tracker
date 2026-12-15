import pytest

from tracker import db


@pytest.fixture
def conn():
    connection = db.connect(":memory:")
    db.init_db(connection)
    yield connection
    connection.close()


@pytest.fixture
def account_id(conn):
    """A bank account whose opening balance is ₹1,000.00."""
    cursor = conn.execute(
        "INSERT INTO accounts (name, type, parser_key, opening_balance_paise) "
        "VALUES ('Test Bank', 'bank', 'KOTAK', 100000)"
    )
    conn.commit()
    return cursor.lastrowid

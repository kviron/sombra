import re


class SafetyError(RuntimeError):
    pass


class BrokerRejected(SafetyError):
    """Backend refusal with a machine code and no values from the request."""

    def __init__(self, code=""):
        self.code = broker_error_code(code)
        super().__init__("Scoped broker rejected operation" + (": " + self.code if self.code else ""))


def broker_error_code(value):
    """Only keep bounded machine-readable tokens from refusal responses."""
    if not isinstance(value, str):
        return ""
    value = value.strip()
    return value if len(value) <= 64 and re.fullmatch(r"[A-Za-z0-9_]+", value) else ""

"""Sustituto minimo de text-to-cad: @model devuelve un objeto con .shape (sin servidor ni visor)."""
class _Doc:
    def __init__(self, shape, name): self.shape, self.id = shape, name
def model(f=None, **kw):
    def wrap(fn):
        cache = {}
        def call():
            if "s" not in cache: cache["s"] = _Doc(fn(), kw.get("name", fn.__name__))
            return cache["s"]
        call.__name__ = fn.__name__
        return call
    return wrap(f) if callable(f) else wrap

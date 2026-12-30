"""Pure region metadata groundwork for NET-07.

No sockets, HTTP requests, event polling, or live session integration here.
Callers must authenticate the event queue and apply the existing outbound
allowlists before establishing a circuit. An announcement isn't authority.
"""
from dataclasses import dataclass, field
import ipaddress
import math
import uuid

MAX_COORD = 1 << 32
MAX_REGION = 2048

def region_handle(raw):
    """LLSD binary U64: two network-order U32 world coordinates."""
    if not isinstance(raw, bytes) or len(raw) != 8:
        raise ValueError("Invalid binary region handle")
    return int.from_bytes(raw, "big")

def endpoint(ip, port):
    if not isinstance(ip, (str, bytes)) or (isinstance(ip, bytes) and len(ip) != 4):
        raise ValueError("Invalid simulator address")
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError("Invalid simulator port")
    return str(ipaddress.IPv4Address(ip)), port

@dataclass(frozen=True)
class Region:
    handle: int
    address: tuple
    width: int = 256
    height: int = 256

    def __post_init__(self):
        if type(self.handle) is not int or not 0 <= self.handle < 1 << 64:
            raise ValueError("Invalid region handle")
        for size in (self.width, self.height):
            if type(size) is not int or not 256 <= size <= MAX_REGION or size % 256:
                raise ValueError("Invalid region dimensions")
        if self.x % 256 or self.y % 256 or self.x + self.width > MAX_COORD or self.y + self.height > MAX_COORD:
            raise ValueError("Invalid region extent")
        if not isinstance(self.address, tuple) or len(self.address) != 2 or endpoint(*self.address) != self.address:
            raise ValueError("Invalid region endpoint")

    @property
    def x(self): return self.handle >> 32

    @property
    def y(self): return self.handle & (MAX_COORD - 1)

    @property
    def key(self):
        # Never pass this U64 through a JSON/JavaScript number.
        return f"{self.handle:016x}"

    def offset_from(self, root):
        return self.x - root.x, self.y - root.y

    def object_key(self, local_id):
        if type(local_id) is not int or not 0 <= local_id < MAX_COORD:
            raise ValueError("Invalid local object identifier")
        return self.key, local_id

    def visible_from(self, x, y, distance):
        if not all(math.isfinite(v) for v in (x, y, distance)) or distance < 0:
            raise ValueError("Invalid view")
        dx = max(self.x - x, 0, x - self.x - self.width)
        dy = max(self.y - y, 0, y - self.y - self.height)
        return math.hypot(dx, dy) <= distance

def parse_enable_simulator(body):
    """Parse the real OpenSim SimulatorInfo map after LLSD decoding."""
    info = body.get("SimulatorInfo") if isinstance(body, dict) else None
    if not isinstance(info, list) or not 1 <= len(info) <= 32:
        raise ValueError("Invalid SimulatorInfo")
    out = []
    for item in info:
        if not isinstance(item, dict):
            raise ValueError("Invalid region announcement")
        try:
            if not isinstance(item["IP"], bytes):
                raise ValueError("Expected binary IPv4 address")
            out.append(Region(region_handle(item["Handle"]), endpoint(item["IP"], item["Port"]),
                              item.get("RegionSizeX", 256), item.get("RegionSizeY", 256)))
        except KeyError:
            raise ValueError("Incomplete region announcement") from None
    return tuple(out)

@dataclass(frozen=True)
class SeedAnnouncement:
    region: Region
    seed: str = field(repr=False)

def correlate_seed(body, agent, announced, allow_endpoint, check_seed):
    """Correlate EstablishAgentCommunication with existing announcements.

    This event omits the region handle in current OpenSim. Require a unique
    previously announced endpoint, same avatar, and independent outbound
    checks. check_seed must be the existing trusted CAPS URL validator, not
    a permissive URL parser. No I/O is performed by this function itself.
    """
    if not isinstance(body, dict):
        raise ValueError("Invalid seed announcement")
    try:
        if uuid.UUID(str(body["agent-id"])) != agent:
            raise ValueError("Unexpected avatar")
        address = body["sim-ip-and-port"]
        if not isinstance(address, str) or len(address) > 32:
            raise ValueError("Invalid endpoint")
        host, port = address.rsplit(":", 1)
        if not port.isascii() or not port.isdecimal():
            raise ValueError("Invalid port")
        dest = endpoint(host, int(port))
        seed = body["seed-capability"]
    except (KeyError, AttributeError, TypeError):
        raise ValueError("Invalid seed announcement") from None
    matches = [r for r in announced if r.address == dest]
    if len(matches) != 1 or not allow_endpoint(dest):
        raise ValueError("Unannounced or forbidden simulator")
    if not isinstance(seed, str) or not seed or len(seed) > 4096:
        raise ValueError("Invalid seed URL")
    check_seed(seed)  # raises on rejection; never log the seed
    return SeedAnnouncement(matches[0], seed)

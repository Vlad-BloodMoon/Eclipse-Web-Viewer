import unittest, uuid, ipaddress
from regions import Region, region_handle, parse_enable_simulator, correlate_seed

def handle(x, y): return ((x << 32) | y).to_bytes(8, "big")
def advertised(x, y, width=256, height=256, ip="203.0.113.8", port=9000):
    return {"Handle":handle(x,y),"IP":ipaddress.IPv4Address(ip).packed,"Port":port,
            "RegionSizeX":width,"RegionSizeY":height}

class RegionsTest(unittest.TestCase):
    def setUp(self):
        self.agent=uuid.uuid4()
        self.root, self.child = parse_enable_simulator({"SimulatorInfo":[
            advertised(0xf0000000, 0x80000000, 512, 256, port=9000),
            advertised(0xf0000200, 0x80000000, 256, 512, ip="203.0.113.9",port=9001)]})
        self.seed={"agent-id":str(self.agent),"sim-ip-and-port":"203.0.113.9:9001",
                   "seed-capability":"https://203.0.113.9:9001/CAPS/mock/"}
        self.allowed=lambda dest:dest==self.child.address
        def check_seed(target):
            if target!=self.seed["seed-capability"]:
                raise ValueError("CAPS not authorized")
        self.check_seed=check_seed

    def test_precision_and_offsets(self):
        self.assertGreater(self.root.handle, 2**53)
        self.assertEqual(self.root.key, "f000000080000000")
        self.assertEqual(self.child.offset_from(self.root),(512,0))
        self.assertNotEqual(self.root.object_key(42),self.child.object_key(42))
        self.assertEqual(region_handle(handle(0xf0000000,0x80000000)),self.root.handle)

    def test_visibility_uses_rectangle_and_actual_size(self):
        x,y=self.root.x+300,self.root.y+100
        self.assertFalse(self.child.visible_from(x,y,128))
        self.assertTrue(self.child.visible_from(x,y,256))
        self.assertTrue(self.child.visible_from(x,y,384))
        self.assertTrue(self.child.visible_from(self.child.x+50,self.child.y+500,0))
        self.assertFalse(self.child.visible_from(self.child.x+300,self.child.y+600,96))
        self.assertTrue(self.child.visible_from(self.child.x+300,self.child.y+600,100))

    def test_seed_requires_endpoint_and_agent_and_policy(self):
        result=correlate_seed(self.seed,self.agent,[self.root,self.child],self.allowed,self.check_seed)
        self.assertEqual(result.region,self.child)
        self.assertNotIn(self.seed["seed-capability"],repr(result))
        for bad in [{"agent-id":str(uuid.uuid4())},
                    {"sim-ip-and-port":"127.0.0.1:9001"},
                    {"sim-ip-and-port":"203.0.113.9:9002"},
                    {"seed-capability":"https://127.0.0.1/admin"}]:
            with self.assertRaises(ValueError):
                correlate_seed({**self.seed,**bad},self.agent,[self.root,self.child],self.allowed,self.check_seed)
        with self.assertRaises(ValueError):
            correlate_seed(self.seed,self.agent,[self.root],self.allowed,self.check_seed)
        with self.assertRaises(ValueError):
            correlate_seed(self.seed,self.agent,[self.child,self.child],self.allowed,self.check_seed)
        with self.assertRaises(ValueError):
            correlate_seed(self.seed,self.agent,[self.child],lambda _:False,self.check_seed)
 
    def test_invalid_announcements(self):
        for bad in [{"Handle":b"x"},{"Handle":1},{"IP":b"abc"},{"IP":"203.0.113.8"},
                    {"Port":0},{"RegionSizeX":1},{"RegionSizeY":257},
                    {"Handle":handle(0xffffff00,256),"RegionSizeX":512},
                    {"Handle":handle(1,256)}]:
            item={**advertised(1024,1024),**bad}
            with self.assertRaises(ValueError):
                parse_enable_simulator({"SimulatorInfo":[item]})
        for body in [{},{"SimulatorInfo":[]},{"SimulatorInfo":[{}]}]:
            with self.assertRaises(ValueError): parse_enable_simulator(body)

if __name__=="__main__": unittest.main()

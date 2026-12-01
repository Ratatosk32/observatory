import datetime
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_neutrinos as B

UTC = datetime.timezone.utc


class Positions(unittest.TestCase):
    def check(self, text, ra, dec, box):
        p = B.parse_position(text)
        self.assertAlmostEqual(p['ra'], ra)
        self.assertAlmostEqual(p['dec'], dec)
        self.assertEqual(p['box'], box)

    def test_formats(self):
        self.check('RA: 165.45 (+0.22/-0.16 deg 90% PSF containment) J2000\nDec: -14.94 (+0.2/-0.19 deg 90% PSF containment) J2000', 165.45, -14.94, [0.22, 0.16, 0.2, 0.19])
        self.check('RA: 77.43 deg (-0.80 deg/+1.30 deg  90% PSF containment) J2000\nDec: 5.72 deg (-0.40 deg/+0.70 deg 90% PSF containment) J2000', 77.43, 5.72, [1.3, 0.8, 0.7, 0.4])
        self.check('RA: 144.58 [-1.45,+1.55] (deg  90% PSF containment) J2000\nDec: -2.13 [-1.2,+0.9] (deg 90% PSF containment) J2000', 144.58, -2.13, [1.55, 1.45, 0.9, 1.2])
        self.check('RA: 225.93 (+/- 0.51 deg  90% PSF containment) J2000\nDec: -0.20 (+/- 0.51 deg 90% PSF containment) J2000', 225.93, -0.2, [0.51, 0.51, 0.51, 0.51])
        self.check('RA: 225.79 ( +1.28 -1.43 deg 90% PSF containment) J2000 \nDec: + 10.47 ( +1.14 -0.89 deg 90% PSF containment) J2000', 225.79, 10.47, [1.28, 1.43, 1.14, 0.89])
        self.check('RA: 87.93 (+3.44/- 2.83 (+1.88/-1.64) deg  90% (50%) PSF containment) J2000\nDec: 8.23 (+2.09/-1.84 (+1.25/-1.19) deg 90% (50%) PSF containment) J2000', 87.93, 8.23, [3.44, 2.83, 2.09, 1.84])

    def test_circle_and_pole(self):
        p = B.parse_position('RA: 266.80 deg (J2000)\nDec: -3.58 deg (J2000)\nError radius: 0.51 deg (90%)')
        self.assertEqual((p['ra'], p['dec'], p['box'], p['rad']), (266.8, -3.58, None, 0.51))
        p = B.parse_position('RA:  27.22 (Dec value too close to pole for accurate error on RA) J2000\nDec: 84.33 (+4.95 -3.13 deg 90% PSF containment) J2000')
        self.assertEqual(p['box'], [None, None, 4.95, 3.13])

    def test_circularised_matches_notice(self):
        self.assertAlmostEqual(B.circularised([0.22, 0.16, 0.2, 0.19], -14.94) * 60, 11.35, places=2)


class Table(unittest.TestCase):
    HTML = '''<table><tr align=left><th>RunNum_EventNum</th><th>Rev</th><th>Date</th><th>Time UT</th><th>NoticeType</th>
<th wrap>RA [deg]</th><th wrap>Dec [deg]</th><th wrap>Error90 [arcmin]</th><th wrap>Error50 [arcmin]</th><th wrap>Energy</th>
<th wrap>Signalness</th><th wrap>FAR [#/yr]</th><th>Comments</th></tr>
<tr align=left><td><a href=x>1_2</a></td><td>1</td><td>20/01/01</td><td>11:00:06.07</td><td>BRONZE</td><td>46.36</td><td>+20.42</td><td>100</td><td>50</td><td>1.2e+02</td><td>3.0e-01</td><td>1.5</td><td>c</td></tr>
<tr align=left><td><a href=x>1_2</a></td><td>0</td><td>19/12/31</td><td>11:00:06.07</td><td>BRONZE</td><td>48.27</td><td>+18.71</td><td>30.8</td><td>12</td><td>1.2e+02</td><td>3.0e-01</td><td>1.5</td><td>c</td></tr>
<!--
<tr align=left><td><a href=x>9_9</a></td><td>0</td><td>19/05/28</td><td>20:05:54.68</td><td>BRONZE</td><td>1</td><td>2</td><td>3</td><td>4</td><td>5</td><td>6</td><td>7</td><td>test</td></tr>
-->
</table>'''

    def test_revisions_and_comments(self):
        ev = B.gold_bronze_events(B.parse_amon_table(self.HTML))
        self.assertEqual(list(ev), ['1_2'])
        e = ev['1_2']
        self.assertEqual(e['rev'], 1)
        self.assertEqual(e['ra'], 46.36)
        self.assertEqual(e['t'], datetime.datetime(2019, 12, 31, 11, 0, 6, 70000, tzinfo=UTC))


class Geometry(unittest.TestCase):
    def test_altitude_is_minus_dec_at_pole(self):
        t = datetime.datetime(2026, 11, 13, 16, 48, 28, tzinfo=UTC)
        for dec in (-60, -10, 0.5, 30, 80):
            g = B.through_earth(100.0, dec, t, None)
            _, dec_now = B.precess(100.0, dec, t)
            self.assertAlmostEqual(g['alt'], -dec_now, delta=0.02)
            self.assertEqual(g['up'], dec_now > 0.0)

    def test_txs_event_matches_astropy(self):
        t = datetime.datetime(2017, 9, 22, 20, 54, 30, 430000, tzinfo=UTC)
        g = B.through_earth(77.43, 5.72, t, None)
        self.assertAlmostEqual(g['L'], 1300.9, delta=1.0)
        self.assertAlmostEqual(g['entry'][0], -78.34, delta=0.02)
        self.assertAlmostEqual(g['entry'][1], 122.13, delta=0.03)

    def test_full_diameter(self):
        t = datetime.datetime(2000, 1, 1, 12, tzinfo=UTC)
        g = B.through_earth(0.0, 89.999, t, 100.0)
        self.assertAlmostEqual(g['L'], 2 * (B.WGS_B + B.ICE_SURFACE_KM) - B.DEPTH_KM, delta=2.0)
        self.assertAlmostEqual(g['X'] * 1e5, 1.10e10, delta=0.05e10)
        self.assertLess(g['T'], 0.2)

    def test_down_going_ice(self):
        t = datetime.datetime(2026, 11, 13, tzinfo=UTC)
        g = B.through_earth(165.0, -30.0, t, 300.0)
        self.assertFalse(g['up'])
        self.assertAlmostEqual(g['L'], B.DEPTH_KM / math.sin(math.radians(30.0)), delta=0.05)
        self.assertGreater(g['T'], 0.99)

    def test_gmst_epoch(self):
        self.assertAlmostEqual(B.gmst_deg(datetime.datetime(2000, 1, 1, 12, tzinfo=UTC)), 280.46061837, places=6)

    def test_cross_section(self):
        self.assertTrue(2e-34 < B.sigma_cm2(100.0) < 4e-34)
        self.assertTrue(B.sigma_cm2(1000.0) > B.sigma_cm2(100.0))


class Healpix(unittest.TestCase):
    def test_nest_corners(self):
        lon, lat = B.nest2ang(1, 0)
        self.assertAlmostEqual(lon, 45.0)
        self.assertAlmostEqual(lat, math.degrees(math.asin(2 / 3)))
        lon, lat = B.nest2ang(1, 4)
        self.assertAlmostEqual(lon, 0.0)
        self.assertAlmostEqual(lat, 0.0)
        lon, lat = B.nest2ang(2, 0)
        self.assertAlmostEqual(lat, math.degrees(math.asin(1 / 3)), places=6)
        lon, lat = B.nest2ang(2, 3)
        self.assertAlmostEqual(lon, 45.0)
        self.assertAlmostEqual(lat, math.degrees(math.asin(1 - 1 / 12)), places=6)


class Threads(unittest.TestCase):
    def c(self, subject, body='', submitter='A. Person at Somewhere <a@b.c>'):
        return {'subject': subject, 'body': body, 'submitter': submitter}

    def test_classify(self):
        self.assertEqual(B.classify(self.c('IceCube-261113A - IceCube observation of a high-energy neutrino candidate track-like event', 'The IceCube Collaboration reports')), ('IceCube', ['nu'], 'alert'))
        self.assertEqual(B.classify(self.c('Fermi-LAT Gamma-ray Observations of IceCube-261113A')), ('Fermi-LAT', ['gamma'], 'obs'))
        self.assertEqual(B.classify(self.c('IceCube-220624A: One Candidate Counterpart from Swift/XRT follow up observations')), ('Swift-XRT', ['xray'], 'cand'))
        self.assertEqual(B.classify(self.c('IceCube-200916A: No Candidate Counterparts from the Zwicky Transient Facility')), ('ZTF', ['optical'], 'limit'))
        self.assertEqual(B.classify(self.c('IceCube-220822A: Classification of AT2022saw as a Type Ia supernova', 'On behalf of the Zwicky Transient Facility collaboration')), ('ZTF', ['optical'], 'obs'))
        self.assertEqual(B.classify(self.c('IceCube-230823A: Event likely due to background', 'The IceCube Collaboration (http://icecube.wisc.edu/) reports')), ('IceCube', ['nu'], 'retract'))
        self.assertEqual(B.classify(self.c('Swift follow-up observations of IceCube-200107A: Identification of X-ray high state for 4FGL J0955.1+3551'))[0], 'Swift')

    def test_names(self):
        self.assertEqual(B.norm_name('IC240926A: BZQJ0955+4532'), 'IceCube-240926A')
        self.assertEqual(B.norm_name('IceCube-161103: MASTER follow-up'), 'IceCube-161103A')
        self.assertEqual(B.norm_name('FACT follow-up of IceCube20171106'), 'IceCube-171106A')
        self.assertIsNone(B.norm_name('IceCube 41485283_132628.amon retraction'))
        self.assertIsNone(B.norm_name('IceCube-Cascade 250804A: Upper limits'))

    def test_author_has_no_email(self):
        self.assertEqual(B.author('A. Zegarelli at Ruhr University Bochum <azegarelli@icecube.wisc.edu>'), 'A. Zegarelli')
        self.assertEqual(B.author('anna.franckowiak@astro.rub.de'), '')

    def test_classification_of_a_candidate_is_an_observation(self):
        self.assertEqual(B.classify(self.c('Classification of AT 2026ahvn in the errorbox of IceCube-261123A', 'GRAWITA, TNG spectrum'))[2], 'obs')
        self.assertEqual(B.classify(self.c('IceCube-250421A: DDOTI Detection of the LAST Candidate'))[2], 'obs')
        self.assertEqual(B.classify(self.c('IceCube-210922A: SMA observation for the JCMT candidate'))[2], 'obs')
        self.assertEqual(B.classify(self.c('IceCube-261123A: One candidate from the Zwicky Transient Facility'))[2], 'cand')

    def alerts(self):
        return [{'name': 'IceCube-261123A', 'id': '143530_34667334', 't': datetime.datetime(2026, 11, 23, 6, 54, 17, tzinfo=UTC)},
                {'name': 'IceCube-191231A', 'id': '133572_82361476', 't': datetime.datetime(2019, 12, 31, 11, 0, 6, tzinfo=UTC)},
                {'name': None, 'id': '134994_1103075', 't': datetime.datetime(2021, 2, 13, 18, 40, 24, tzinfo=UTC)}]

    def resolve(self, subject):
        by_day = {}
        for a in self.alerts():
            by_day.setdefault(a['t'].strftime('%y%m%d'), []).append(a)
        return [n for m in B.NAME_RX.finditer(subject) for n in B.resolve_names(m, by_day)]

    def test_master_subject_forms(self):
        self.assertEqual(self.resolve('IceCube Alert 261123A: Global MASTER-Net observations report'), ['IceCube-261123A'])
        self.assertEqual(self.resolve('IceCube Alert 210213.78: Global MASTER-Net observations report'), ['134994_1103075'])
        self.assertEqual(self.resolve('IceCube Alert 200101.46: Global MASTER-Net observations report'), ['IceCube-191231A'])
        self.assertEqual(self.resolve('IceCube Alert 210213.30: Global MASTER-Net observations report'), [])

    def test_observation_time(self):
        t0 = datetime.datetime(2026, 11, 23, 6, 54, 17, tzinfo=UTC)
        body = 'started inspect of the IceCube Alert 261123A errorbox 12935 sec after notice time and 12999 sec after trigger time at 2026-11-23 10:30:56 UT'
        self.assertAlmostEqual(B.obs_hours(body, t0, 33.1), 3.61, places=2)
        self.assertAlmostEqual(B.obs_hours('The observation was performed on 2026-11-27 12:59:12, after the event.', t0, 177.0), 102.08, places=2)
        self.assertIsNone(B.obs_hours('The IceCube event was detected on 2026-11-23 at 06:54:17 UT.', t0, 20.0))
        self.assertIsNone(B.obs_hours('observed 400 hours after the trigger', t0, 20.0))

    def test_candidate_table_with_blank_lines(self):
        body = ('| ZTF Name     | IAU Name   | RA (deg)    | DEC (deg)   |\n'
                '+-------------------------------------------------------+\n\n'
                '| ZTF26accqpcr | AT2026ahvn | 320.8718982 | +25.3739940 |\n\n'
                'Text after the table.\n')
        self.assertEqual(B.table_candidates(body), [('AT2026ahvn', 320.8718982, 25.373994)])

    def test_sexagesimal(self):
        self.assertAlmostEqual(B.sky_value('21:21:48.0', True), 320.45)
        self.assertAlmostEqual(B.sky_value('-14:56:24', False), -14.94)
        self.assertIsNone(B.sky_value('400.0', True))


class Spread(unittest.TestCase):
    def test_entry_spread_grows_with_the_region(self):
        t = datetime.datetime(2026, 11, 23, 6, 54, 17, tzinfo=UTC)
        small = {'ra': 320.45, 'dec': 24.58, 't': t, 'box': [0.2, 0.2, 0.2, 0.2]}
        large = dict(small, box=[1.59, 1.35, 1.68, 1.56])
        centre = B.ray(320.45, 24.58, t)['entry']
        s1, _ = B.entry_spread(small, centre)
        s2, straddle = B.entry_spread(large, centre)
        self.assertLess(s1, s2)
        self.assertFalse(straddle)
        _, straddle = B.entry_spread({'ra': 46.0, 'dec': 0.5, 't': t, 'box': [1, 1, 1, 1]}, B.ray(46.0, 0.5, t)['entry'])
        self.assertTrue(straddle)


if __name__ == '__main__':
    unittest.main()

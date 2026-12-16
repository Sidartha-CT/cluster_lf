#!/usr/bin/env python3
"""
NAME:       create_station.py

PURPOSE:    Create and configure one or more of WiFi stations ports using the
            specified parent radio.

NOTES:      This script is intended to only create and configure stations. See other scripts
            like 'test_l3.py' to create and run tests.

            By default, the script will also attempt to connect the WiFi stations as configured
            unless the '--create_admin_down' argument is specified.

            --mode <mode_num>
                Set the station WiFi mode (e.g. to configure a 802.11be radio as 802.11ax)
                See the 'add_sta' command's mode option in the CLI documentation for
                available mode settings. Link here: http://www.candelatech.com/lfcli_ug.php#add_sta

            --station_flags  <station_flags>
                Comma-separated list of flags to configure the station with (e.g. 'ht160_enable,disable_sgi'
                to enable 160MHz channel usage and disable 802.11ac short guard interval (SGI), respectively).
                Note that other options like '--security' configure authentication-based station flags.
                See the 'add_sta' command's 'flags' option in the CLI documentation for available options.
                Link here: http://www.candelatech.com/lfcli_ug.php#add_sta

            --aux_mgt / --aux_mgt_lite
                Enable the 'Aux mgt' and/or 'Aux mgt lite' port flags on the created station
                (set_port current_flags + interest 'aux_mgt'). Aux mgt lite only takes effect
                with Aux mgt, so '--aux_mgt_lite' also enables '--aux_mgt'. Only one admin-up
                Aux mgt port is allowed per resource, so use '--num_stations 1'.
                For Aux mgt lite, the LANforge system must also have lfconfig 'bind_mgt' set
                (or the file /home/lanforge/LF_VRF_ISOLATE) and the server restarted.

            --static_ip / --netmask / --gateway / --dns_servers
                Give the station(s) a static IPv4 address instead of DHCP. With more than one
                station, each gets the next address (e.g. .50, .51, .52).

            --lf_realm / --lf_resource
                First, before the station is created: SSH to the LANforge system (default: the
                resource that owns --radio, user root / password lanforge), run the text-mode
                lfconfig to change its realm and/or resource ID, restart LANforge there and wait
                for it to rejoin the manager. The station is then created on the new resource ID
                (--radio 1.3.wiphy4 with --lf_resource 5 creates it on 1.5.wiphy4).
                Its setup mode is checked first: only a system in 'resource' mode is changed.
                One in 'both' or 'manager' mode runs a manager, so the change is skipped with a
                warning and the station is still created.
                There is no REST/CLI API for these: they are lfconfig start-up settings.

            --country_code 840
                United States   :   840     |       Dominican Rep   :   214     |      Japan (JE2)     :   397     |      Portugal        :   620
                Albania         :   8       |       Ecuador         :   218     |      Jordan          :   400     |      Pueto Rico      :   630
                Algeria         :   12      |       Egypt           :   818     |      Kazakhstan      :   398     |      Qatar           :   634
                Argentina       :   32      |       El Salvador     :   222     |      North Korea     :   408     |      Romania         :   642
                Bangladesh      :   50      |       Estonia         :   233     |      South Korea     :   410     |      Russia          :   643
                Armenia         :   51      |       Finland         :   246     |      South Korea     :   411     |      Saudi Arabia    :   682
                Australia       :   36      |       France          :   250     |      Kuwait          :   414     |      Singapore       :   702
                Austria         :   40      |       Georgia         :   268     |      Latvia          :   428     |      Slovak Republic :   703
                Azerbaijan      :   31      |       Germany         :   276     |      Lebanon         :   422     |      Slovenia        :   705
                Bahrain         :   48      |       Greece          :   300     |      Liechtenstein   :   438     |      South Africa    :   710
                Barbados        :   52      |       Guatemala       :   320     |      Lithuania       :   440     |      Spain           :   724
                Belarus         :   112     |       Haiti           :   332     |      Luxembourg      :   442     |      Sweden          :   752
                Belgium         :   56      |       Honduras        :   340     |      Macau           :   446     |      Switzerland     :   756
                Belize          :   84      |       Hong Kong       :   344     |      Macedonia       :   807     |      Syria           :   760
                Bolivia         :   68      |       Hungary         :   348     |      Malaysia        :   458     |      Taiwan          :   158
                BiH             :   70      |       Iceland         :   352     |      Mexico          :   484     |      Thailand        :   764
                Brazil          :   76      |       India           :   356     |      Monaco          :   492     |      Trinidad &Tobago:   780
                Brunei          :   96      |       Indonesia       :   360     |      Morocco         :   504     |      Tunisia         :   788
                Bulgaria        :   100     |       Iran            :   364     |      Netherlands     :   528     |      Turkey          :   792
                Canada          :   124     |       Ireland         :   372     |      Aruba           :   533     |      U.A.E.          :   784
                Chile           :   152     |       Israel          :   376     |      New Zealand     :   554     |      Ukraine         :   804
                China           :   156     |       Italy           :   380     |      Norway          :   578     |      United Kingdom  :   826
                Colombia        :   170     |       Jamaica         :   388     |      Oman            :   512     |      Uruguay         :   858
                Costa Rica      :   188     |       Japan           :   392     |      Pakistan        :   586     |      Uzbekistan      :   860
                Croatia         :   191     |       Japan (JP1)     :   393     |      Panama          :   591     |      Venezuela       :   862
                Cyprus          :   196     |       Japan (JP0)     :   394     |      Peru            :   604     |      Vietnam         :   704
                Czech Rep       :   203     |       Japan (JP1-1)   :   395     |      Philippines     :   608     |      Yemen           :   887
                Denmark         :   208     |       Japan (JE1)     :   396     |      Poland          :   616     |      Zimbabwe        :   716

            --no_pre_cleanup
                Disables station cleanup before creation of stations. Default behavior will remove any existing stations.

            --cleanup
                Add this flag to clean up stations after creation

            --eap_method <eap_method>
                EAP method used by station in authentication.
                See the 'set_wifi_extra' command's 'eap' option in the CLI documentation for available options.
                Link here: http://www.candelatech.com/lfcli_ug.php#set_wifi_extra

            --key_mgmt <protocol>
                Key management protocol used by the station in authentication.

            --pairwise_cipher <cipher>
                Pairwise cipher used by station in authentication.
                See the 'set_wifi_extra' command's 'pairwise' option in the CLI documentation for available options.
                Link here: http://www.candelatech.com/lfcli_ug.php#set_wifi_extra

            --groupwise_cipher <cipher>
                Groupwise cipher used by station in authentication.
                See the 'set_wifi_extra' command's 'groupwise' option in the CLI documentation for available options.
                Link here: http://www.candelatech.com/lfcli_ug.php#set_wifi_extra

            --eap_identity <eap_identity>
                EAP identity (i.e. username) used by the station in authentication.

            --eap_password <eap_password>
                EAP password used by the station in authentication.

            --pk_passwd <password>
                Private key password used by the station in authentication. Required for TLS-based authentication.

            --ca_cert <path_to_certificate>
                Path to Certificate authority certificate used by the station in authentication.
                Required for TLS-based authentication.
                Note this is the path on the LANforge system where this station will be created.

            --private_key <path_to_private_key>
                Path to private key used by the station in authentication. Required for TLS-based authentication.
                Note this is the path on the LANforge system where this station will be created.

EXAMPLE:    # Create a single station
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.1.wiphy1 \
                --ssid      <ssid> \
                --passwd    <password> \
                --security  wpa2

            # Let the script pick the radio on resource 1.7 ('auto' alone means 1.1.auto).
            # It tries the usable radios, best first, until the station gets an IP.
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.7.auto \
                --ssid      <ssid> \
                --passwd    <password> \
                --security  wpa2

            # Create multiple stations with initial band preference 5G
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.1.wiphy1 \
                --ssid      <ssid> \
                --passwd    <password> \
                --security  wpa2 \
                --num_stations 10 \
                --initial_band_pref 5G

            # Create multiple stations
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --num_stations  10

            # Create a multiple stations, all associated to specific BSSID
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.1.wiphy1 \
                --ssid      <ssid> \
                --bssid     <bssid> \
                --passwd    <password> \
                --security  wpa2

            # Create a multiple stations with specific numbering scheme
            # In this example, create five stations with names of the format: "sta1000", "sta1001", "sta1002", etc.
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --start_id      1000 \
                --num_stations  5

            # Create a station, configuring radio settings like antenna, channel, etc.
            # In this example, configure radio to use antennas (2x2 station) and channel 6
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --radio_antenna 2 \
                --radio_channel 6

            # Create a station, configuring the station to be a specific WiFi mode
            # (e.g. configuring an 802.11ax-capable radio to create an 802.11ac station)
            # See the 'add_sta' command's mode option in the CLI documentation for
            # available mode settings. Link here: http://www.candelatech.com/lfcli_ug.php#add_sta
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.1.wiphy1 \
                --ssid      <ssid> \
                --passwd    <password> \
                --security  wpa2 \
                --mode      6

            # Create a station, configuring specific station flags
            # In this example, enable 160MHz channels and disable 802.11ac short guard interval (SGI).
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --radio_antenna 2 \
                --radio_channel 6 \
                --station_flags "ht160_enable,disable_sgi"

            # Create a station using TLS-based enterprise authentication
            # Note that paths are paths on the LANforge system where the station will be created.
            ./create_station.py \
                --mgr               <lanforge ip> \
                --radio             1.1.wiphy1 \
                --ssid              <ssid> \
                --security          <wpa2|wpa3> \
                --key_mgmt          <key_mgmt> \
                --pairwise_cipher   <cipher> \
                --groupwise_cipher  <cipher> \
                --eap_method        TLS \
                --eap_identity      <username> \
                --eap_password      <password> \
                --pk_passwd         <password> \
                --private_key       <path> \
                --ca_cert           <path>

            # Create a station using TTLS-based enterprise authentication
            ./create_station.py \
                --mgr               <lanforge ip> \
                --radio             1.1.wiphy1 \
                --ssid              <ssid> \
                --security          <wpa2|wpa3> \
                --key_mgmt          <TTLS|PEAP> \
                --pairwise_cipher   <cipher> \
                --groupwise_cipher  <cipher> \
                --eap_method        TTLS \
                --eap_identity      <username> \
                --eap_password      <password>

            #    Create station specifying a custom 'wpa_supplicant' config command
            #    In this example, specify a background scanning 'wpa_supplicant' command, useful for roaming.
            #    Here, the background scan is configured to a threshold of -65 dBm RSSI with a short and long interval of 50 and 300 seconds.
            #    See 'man wpa_supplicant.conf' for more information.
            ./create_station.py \
                --mgr               <lanforge ip> \
                --radio             1.1.wiphy1 \
                --ssid              <ssid> \
                --passwd            <password> \
                --security          wpa2 \
                --custom_wifi_cmd   'bgscan="simple:50:-65:300"'

            # Clustered setup: create a station on the first resource's radio (1.1.wiphy0)
            # with the 'Aux mgt' and 'Aux mgt lite' port flags enabled
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy0 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --num_stations  1 \
                --aux_mgt \
                --aux_mgt_lite

            # First move resource 1.3 to realm 62 / resource 5 over SSH (root / lanforge),
            # restarting LANforge on it, then create the station on 1.5.wiphy1
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.3.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --num_stations  1 \
                --aux_mgt \
                --aux_mgt_lite \
                --static_ip     192.168.200.50/24 \
                --gateway       192.168.200.1 \
                --lf_realm      62 \
                --lf_resource   5

SCRIPT_CLASSIFICATION:
            Creation

SCRIPT_CATEGORIES:
            Functional

STATUS:     Functional

VERIFIED_ON:
            9-JUN-2023,
            GUI Version:  5.4.6
            Kernel Version: 5.19.17+

LICENSE:    Free to distribute and modify. LANforge systems must be licensed.
            Copyright (C) 2020-2026 Candela Technologies Inc

INCLUDE_IN_README:
            False
"""
import sys
import os
import importlib
import argparse
import pprint
import logging
import shlex
import time
import ipaddress
import re

logger = logging.getLogger(__name__)
if sys.version_info[0] != 3:
    logger.critical("This script requires Python 3")
    exit(1)


sys.path.append(os.path.join(os.path.abspath(__file__ + "../../../")))

lfcli_base = importlib.import_module("py-json.LANforge.lfcli_base")
LFCliBase = lfcli_base.LFCliBase
LFUtils = importlib.import_module("py-json.LANforge.LFUtils")
realm = importlib.import_module("py-json.realm")
Realm = realm.Realm
lf_logger_config = importlib.import_module("py-scripts.lf_logger_config")
lf_modify_radio = importlib.import_module("py-scripts.lf_modify_radio")
add_sta = importlib.import_module("py-json.LANforge.add_sta")


class CreateStation(Realm):
    # Map values displayed in GUI to values accepted by the server
    # Key is value displayed in GUI, value is value accepted by server
    EAP_METHOD_MAP = {
        "DEFAULT": "DEFAULT",
        "EAP-MD5": "MD5",
        "MSCHAPV2": "MSCHAPV2",
        "EAP-OTP": "OTP",
        "EAP-GTC": "GTC",
        "EAP-TLS": "TLS",
        "EAP-PEAP": "PEAP",
        "EAP-TTLS": "TTLS",
        "EAP-SIM": "SIM",
        "EAP-AKA": "AKA",
        "EAP-PSK": "PSK",
        "EAP-IKEV2": "IKEV2",
        "EAP-FAST": "FAST",
        "WFA-UNAUTH-TLS": "WFA-UNAUTH-TLS",
        "TTLS PEAP TLS": "TTLS PEAP TLS",
    }

    KEY_MGMT_MAP = {
        "DEFAULT": "DEFAULT",
        "NONE": "NONE",
        "WPA-PSK": "WPA-PSK",
        "FT-PSK (11r)": "FT-PSK",
        "FT-EAP (11r)": "FT-EAP",
        "FT-SAE (11r)": "FT-SAE",
        "FT-SAE-EXT-KEY (11r)": "FT-SAE-EXT-KEY",
        "FT-EAP-SHA384 (11r)": "FT-EAP-SHA-384",
        "WPA-EAP": "WPA-EAP",
        "OSEN": "OSEN",
        "IEEE8021X": "IEEE8021X",
        "WPA-PSK-SHA256": "WPA-PSK-SHA256",
        "WPA-EAP-SHA256": "WPA-EAP-SHA256",
        "PSK & EAP 128": "WPA-PSK WPA-EAP",
        "PSK & EAP 256": "WPA-PSK-256 WPA-EAP-256",
        "PSK & EAP 128/256": "WPA-PSK WPA-EAP WPA-PSK-256 WPA-EAP-256",
        "SAE": "SAE",
        "SAE-EXT-KEY": "SAE-EXT-KEY",
        "WPA-EAP-SUITE-B": "WPA-EAP-SUITE-B",
        "WPA-EAP-SUITE-B-192": "WPA-EAP-SUITE-B-192",
        "FILS-SHA256": "FILS-SHA256",
        "FILS-SHA384": "FILS-SHA384",
        "OWE": "OWE",
    }

    PAIRWISE_CIPHER_MAP = {
        "DEFAULT": "DEFAULT",
        "CCMP": "CCMP",
        "TKIP": "TKIP",
        "NONE": "NONE",
        "CCMP TKIP": "CCMP TKIP",
        "CCMP-256": "CCMP-256",
        "GCMP (wpa3)": "GCMP",
        "GCMP-256 (wpa3)": "GCMP-256",
        "CCMP/GCMP-256 (wpa3)": "GCMP-256 CCMP-256",
    }

    GROUPWISE_CIPHER_MAP = {
        "DEFAULT": "DEFAULT",
        "CCMP": "CCMP",
        "WEP104": "WEP104",
        "WEP40": "WEP40",
        "GTK_NOT_USED": "GTK_NOT_USED",
        "GCMP-256 (wpa3)": "GCMP-256",
        "CCMP-256 (wpa3)": "CCMP-256",
        "GCMP/CCMP-256 (wpa3)": "GCMP-256 CCMP-256",
        "All": "CCMP TKIP WEP104 WEP40 CCMP-256 GCMP-256",
    }

    def __init__(self,
                 mgr,
                 mgr_port,
                 proxy,
                 debug,
                 up,
                 radio,
                 ssid,
                 bssid,
                 mode,
                 sta_list,
                 station_flags,
                 mac_pattern,
                 security,
                 password,
                 eap_method,
                 eap_identity,
                 eap_anonymous_identity,
                 eap_password,
                 eap_phase1,
                 eap_phase2,
                 pk_passwd,
                 ca_cert,
                 private_key,
                 key_mgmt,
                 pairwise_cipher,
                 groupwise_cipher,
                 set_txo_data,
                 custom_wifi_cmd,
                 initial_band_pref,
                 aux_mgt=False,
                 aux_mgt_lite=False,
                 static_ips=None,
                 static_netmask=None,
                 gateway=None,
                 dns_servers=None,
                 **kwargs):
        super().__init__(mgr,
                         mgr_port)
        self.host = mgr
        self.port = mgr_port
        self.debug = debug
        self.up = up
        self.ssid = ssid
        self.bssid = bssid

        self.mode = mode
        if mode:
            if str.isalpha(mode):
                self.mode = add_sta.add_sta_modes[mode]

        self.sta_list = sta_list
        self.sta_flags = station_flags
        self.radio = radio
        self.timeout = 120
        self.security = security
        self.initial_band_pref = initial_band_pref
        self.password = password

        # Translate from options displayed in the GUI to options
        # that the server actually understands
        if eap_method in self.EAP_METHOD_MAP:
            self.eap_method = self.EAP_METHOD_MAP[eap_method]
        else:
            self.eap_method = eap_method

        self.eap_identity = eap_identity
        self.eap_anonymous_identity = eap_anonymous_identity
        self.eap_password = eap_password
        self.eap_phase1 = eap_phase1
        self.eap_phase2 = eap_phase2
        self.pk_passwd = pk_passwd
        self.ca_cert = ca_cert
        self.private_key = private_key

        # Translate from options displayed in the GUI to options
        # that the server actually understands
        if key_mgmt in self.KEY_MGMT_MAP:
            self.key_mgmt = self.KEY_MGMT_MAP[key_mgmt]
        else:
            self.key_mgmt = key_mgmt

        if pairwise_cipher in self.PAIRWISE_CIPHER_MAP:
            self.pairwise_cipher = self.PAIRWISE_CIPHER_MAP[pairwise_cipher]
        else:
            self.pairwise_cipher = pairwise_cipher

        if groupwise_cipher in self.GROUPWISE_CIPHER_MAP:
            self.groupwise_cipher = self.GROUPWISE_CIPHER_MAP[groupwise_cipher]
        else:
            self.groupwise_cipher = groupwise_cipher

        self.set_txo_data = set_txo_data
        self.custom_wifi_cmd = custom_wifi_cmd

        # 'Aux mgt' / 'Aux mgt lite' port flags, applied with set_port after the
        # stations are created. Bits are resolved in build().
        self.aux_mgt = aux_mgt
        self.aux_mgt_lite = aux_mgt_lite
        self.aux_current_flags = 0
        self.aux_interest_flags = 0

        # Static IPv4: one address per station (same order as sta_list), DHCP off.
        self.static_ips = static_ips
        self.static_netmask = static_netmask
        self.gateway = gateway
        self.dns_servers = dns_servers

        self.station_profile = self.new_station_profile()
        self.station_profile.lfclient_url = self.lfclient_url
        self.station_profile.ssid = self.ssid
        self.station_profile.bssid = self.bssid
        self.station_profile.ssid_pass = self.password,
        self.station_profile.security = self.security
        self.station_profile.mode = self.mode
        self.station_profile.set_command_param("add_sta", "mac", mac_pattern)

        if self.static_ips:
            # Create the stations with DHCP off; the 'dhcp' interest bit stays set,
            # so this clears the DHCP flag. Addresses are set per station in build().
            self.station_profile.set_command_flag("set_port", "use_dhcp", 0)

        if self.sta_flags is not None:
            _flags = self.sta_flags.split(',')
            for flags in _flags:
                logger.info(f"Selected Flags: '{flags}'")
                self.station_profile.set_command_flag("add_sta", flags, 1)

        logger.debug(pprint.pformat(self.sta_list))

    def cleanup(self):
        """Remove any conflicting LANforge port(s)."""
        for station in self.sta_list:
            logger.info('Removing the station {} if exists'.format(station))
            if not self.port_exists(station, debug=False):
                continue
            # LANforge refuses to delete a port that is Aux-Management and admin up
            # (server Card::deleteVLAN). Clear its Aux mgt flags and admin it down first.
            shelf, resource, port, *nil = LFUtils.name_to_eid(station)
            self.json_post("/cli-json/set_port", {
                "shelf": shelf,
                "resource": resource,
                "port": port,
                "current_flags": self.IF_DOWN_CURRENT_FLAG,  # Aux mgt / Aux mgt lite bits off
                "interest": self.INTEREST_IFDOWN | self.AUX_MGT_INTEREST_FLAG,
            })
            self.rm_port(station, check_exists=False)
        if (not LFUtils.wait_until_ports_disappear(base_url=self.station_profile.lfclient_url, port_list=self.sta_list, debug=self.debug)):
            logger.info('All stations are not removed or a timeout occurred. Aborting.')
            exit(1)

    def build(self):
        """Create LANforge port(s) as specified."""
        self.station_profile.use_security(security_type=self.security,
                                          ssid=self.ssid,
                                          passwd=self.password)

        self.resolve_aux_mgt_flags()

        logger.info("Creating stations")
        self.station_profile.set_command_flag("add_sta", "create_admin_down", 1)

        band_pref = {"2.4GHz": 2, "5GHz": 5, "6GHz": 6}.get(self.initial_band_pref, 0)
        self.station_profile.set_wifi_extra2(initial_band_pref=band_pref)
        if not self.eap_method:
            # Not 802.1X, but user may have specified other parameters
            #
            # When add support for other parameters, need to be careful here.
            # Default from args is currently 'None' when unspecified
            if self.key_mgmt:
                # For whatever reason, setting the key mgmt here (using 'set_wifi_extra')
                # clears the 'Key/Phrase' field set by 'add_sta'. Following workaround uses
                # the 'set_wifi_extra' command's 'psk' parameter to set the 'WPA PSK'
                # field in the 'Advanced Configuration' tab
                #
                # Hack to get around unfortunate argparse/initializer default settings which
                # would result in 'null' password when password is not specified
                if not self.password:
                    self.password = "[BLANK]"

                # Have to set 'Advanced/802.1X' flag in order for 'psk' argument to take.
                # This works around limitation in the GUI which does a check for 'Key/Phrase'
                # length when WPA/WPA2/WPA3 enabled (but that field is sadly also cleared here)
                self.station_profile.set_wifi_extra(key_mgmt=self.key_mgmt,
                                                    psk=self.password)
                self.station_profile.set_command_flag(command_name="add_sta",
                                                      param_name="8021x_radius",
                                                      value=1)  # Enable Advanced/802.1X flag
        else:
            # Configure station 802.1X settings
            if self.eap_method == 'TLS':
                self.station_profile.set_wifi_extra(key_mgmt=self.key_mgmt,
                                                    pairwise=self.pairwise_cipher,
                                                    group=self.groupwise_cipher,
                                                    eap=self.eap_method,
                                                    identity=self.eap_identity,
                                                    private_key=self.private_key,
                                                    ca_cert=self.ca_cert,
                                                    pk_password=self.pk_passwd,
                                                    phase1=self.eap_phase1,
                                                    phase2=self.eap_phase2)
            elif self.eap_method == 'TTLS' or self.eap_method == 'PEAP':
                self.station_profile.set_wifi_extra(key_mgmt=self.key_mgmt,
                                                    pairwise=self.pairwise_cipher,
                                                    group=self.groupwise_cipher,
                                                    eap=self.eap_method,
                                                    identity=self.eap_identity,
                                                    anonymous_identity=self.eap_anonymous_identity,
                                                    passwd=self.eap_password,
                                                    phase1=self.eap_phase1,
                                                    phase2=self.eap_phase2)

            # Security type comes in one of following formats (possibly capitalized),
            # so need to check if substring:
            #   'type'
            #   '<type1|type2>'
            if 'wpa3' in self.security or 'WPA3' in self.security:
                self.station_profile.set_command_param("add_sta", "ieee80211w", 2)

            self.desired_add_sta_flags = []
            self.desired_add_sta_flags_mask = []
            self.station_profile.set_command_flag(command_name="add_sta", param_name="8021x_radius", value=1)  # enable 802.1x flag
            # self.station_profile.set_command_flag(command_name="add_sta", param_name="80211r_pmska_cache", value=1)  # enable 80211r_pmska_cache flag

        # User may want to enable 802.11u, so need to double check (band-aid fix for now).
        # If not specified, then disable it, as the StationProfile class enables it by default,
        # and that may cause headaches.
        #
        # Note that station flags are also set in CreateStation constructor.
        if not self.sta_flags or (self.sta_flags and "80211u_enable" not in self.sta_flags):
            self.station_profile.set_command_flag(command_name="add_sta", param_name="80211u_enable", value=0)

        self.station_profile.set_command_param(
            "set_port", "report_timer", 1500)
        self.station_profile.set_command_flag("set_port", "rpt_timer", 1)
        if self.set_txo_data is not None:
            self.station_profile.set_wifi_txo(
                txo_ena=self.set_txo_data["txo_enable"],
                tx_power=self.set_txo_data["txpower"],
                pream=self.set_txo_data["pream"],
                mcs=self.set_txo_data["mcs"],
                nss=self.set_txo_data["nss"],
                bw=self.set_txo_data["bw"],
                retries=self.set_txo_data["retries"],
                sgi=self.set_txo_data["sgi"],
            )

        if self.station_profile.create(radio=self.radio,
                                       sta_names_=self.sta_list,
                                       debug=self.debug,
                                       up_=self.up):
            self._pass("Stations created.")
        else:
            self._fail("Stations not properly created.")
        # Custom Wifi setting
        if self.custom_wifi_cmd:
            for sta in self.sta_list:
                self.set_custom_wifi(resource=int(sta.split('.')[1]),
                                     station=str(sta.split('.')[2]),
                                     cmd=self.custom_wifi_cmd)

        self.apply_static_ip()
        self.apply_aux_mgt_flags()

        if self.up:
            self.station_profile.admin_up()
            if not LFUtils.wait_until_ports_admin_up(base_url=self.lfclient_url,
                                                     port_list=self.station_profile.station_names,
                                                     debug_=self.debug,
                                                     timeout=10):
                self._fail("Unable to bring all stations up")
                return
            if self.wait_for_ip(station_list=self.station_profile.station_names, timeout_sec=-1):
                self._pass("All stations got IPs", print_=True)
                self._pass("Station build finished", print_=True)
            else:
                self._fail("Stations failed to get IPs", print_=True)
                self._fail("FAIL: Station build failed", print_=True)
                logger.info("Please re-check the configuration applied")

    # set_port bits, as the LANforge server defines them (server/Port.h, server/gui_msgs.h):
    #   current_flags: IF_AUX_MGT = bit 47, IF_AUX_MGT_LITE = bit 59
    #   interest:      INTERESTED_IN_AUX_MGT = bit 29 covers BOTH flags, so they
    #                  must always be sent together or the other one is cleared.
    AUX_MGT_CURRENT_FLAG = 1 << 47       # 0x800000000000
    AUX_MGT_LITE_CURRENT_FLAG = 1 << 59  # 0x800000000000000
    AUX_MGT_INTEREST_FLAG = 1 << 29      # 0x20000000

    def resolve_aux_mgt_flags(self):
        """Work out the set_port current_flags/interest bits for the requested Aux mgt flags."""
        self.aux_current_flags = 0
        self.aux_interest_flags = 0
        if self.aux_mgt:
            self.aux_current_flags |= self.AUX_MGT_CURRENT_FLAG
        if self.aux_mgt_lite:
            self.aux_current_flags |= self.AUX_MGT_LITE_CURRENT_FLAG
        if self.aux_current_flags:
            self.aux_interest_flags = self.AUX_MGT_INTEREST_FLAG

    # set_port interest bits (server/gui_msgs.h INTERESTED_IN_*). Only these are sent,
    # so no other port setting is touched. 'dhcp' applies the use_dhcp current flag.
    INTEREST_IP = 0x4
    INTEREST_MASK = 0x8
    INTEREST_GW = 0x10
    INTEREST_DHCP = 0x4000
    INTEREST_IFDOWN = 0x800000      # INTERESTED_IN_IFDOWN, bit 23
    IF_DOWN_CURRENT_FLAG = 0x1      # current_flags 'if_down'

    def apply_static_ip(self):
        """Give each created station its static IPv4 address, with DHCP off."""
        if not self.static_ips:
            return
        interest = self.INTEREST_DHCP | self.INTEREST_IP | self.INTEREST_MASK
        if self.gateway:
            interest |= self.INTEREST_GW
        for sta, ip in zip(self.sta_list, self.static_ips):
            shelf, resource, port, *nil = LFUtils.name_to_eid(sta)
            data = {
                "shelf": shelf,
                "resource": resource,
                "port": port,
                "current_flags": 0,  # use_dhcp off
                "interest": interest,
                "ip_addr": ip,
                "netmask": self.static_netmask,
            }
            if self.gateway:
                data["gateway"] = self.gateway
            if self.dns_servers:
                data["dns_servers"] = self.dns_servers
            logger.info("Static IP on %s: %s/%s gateway %s dns %s", sta, ip, self.static_netmask,
                        self.gateway or "-", self.dns_servers or "-")
            self.json_post("/cli-json/set_port", data)

    def apply_aux_mgt_flags(self):
        """Enable 'Aux mgt' and/or 'Aux mgt lite' on every created station.

        Only the Aux mgt interest bit is sent, so no other port setting is touched.
        """
        if not self.aux_current_flags:
            return
        enabled = [name for name, on in (("Aux mgt", self.aux_mgt), ("Aux mgt lite", self.aux_mgt_lite)) if on]
        for sta in self.sta_list:
            shelf, resource, port, *nil = LFUtils.name_to_eid(sta)
            logger.info("Enabling %s on %s", " + ".join(enabled), sta)
            self.json_post("/cli-json/set_port", {
                "shelf": shelf,
                "resource": resource,
                "port": port,
                "current_flags": self.aux_current_flags,
                "interest": self.aux_interest_flags,
            })

    def modify_radio(self, mgr, radio, antenna, channel, tx_power, country_code):
        """Configure LANforge WiFi radio port as specified."""
        shelf, resource, radio, *nil = LFUtils.name_to_eid(radio)

        modify_radio = lf_modify_radio.lf_modify_radio(lf_mgr=mgr)
        modify_radio.set_wifi_radio(_resource=resource,
                                    _radio=radio,
                                    _shelf=shelf,
                                    _antenna=antenna,
                                    _channel=channel,
                                    _txpower=tx_power,
                                    _country_code=country_code)

    def get_sub_radios(self, radio):
        """Query LANforge system for sub-wiphys of a combined WiFi radio."""
        shelf, resource, name, *nil = LFUtils.name_to_eid(radio)
        if not name.endswith('c'):
            return []

        response = super().json_get("/port/{}/{}?fields=alias,parent+dev,port+type".format(shelf, resource))
        if not response:
            logger.warning("Could not read ports for %s", radio)
            return []

        interfaces = response.get('interfaces', [])
        if 'interface' in response:
            interfaces = [{radio: response['interface']}]

        sub_radios = []
        for entry in interfaces:
            for eid, info in entry.items():
                if info.get('port type') == 'WIFI-Radio' and info.get('parent dev') == name:
                    sub_radios.append(eid)
        return sorted(sub_radios)

    def configure_sub_radios(self, mgr, radio, antenna):
        """Configure antenna on all sub-wiphys of a combined WiFi radio."""
        sub_radios = self.get_sub_radios(radio)
        if not sub_radios:
            return
        logger.info("%s is a combined radio, applying antenna %s to sub radios: %s",
                    radio, antenna, ', '.join(sub_radios))
        for sub_radio in sub_radios:
            self.modify_radio(mgr=mgr, radio=sub_radio, antenna=antenna,
                              channel=None, tx_power=None, country_code=None)

    def get_station_list(self):
        """Query LANforge system for list of all WiFi Station ports."""
        response = super().json_get("/port/list?fields=_links,alias,device,port+type")

        available_stations = []
        for interface_name in response['interfaces']:
            if 'sta' in list(interface_name.keys())[0]:
                available_stations.append(list(interface_name.keys())[0])

        return available_stations


class LFConfigSSH:
    """Change a LANforge system's lfconfig realm and resource ID over SSH.

    LANforge has no REST or CLI command for these. They are start-up settings that the
    text-mode lfconfig writes to <lf_home>/config.values; lfconfig also regenerates the
    start files and stops LANforge, which is then started again with serverctl.bash.
    """

    # lfconfig option name -> key it is saved under in config.values
    CONFIG_KEYS = {"realm": "realm", "resource": "first_client"}

    def __init__(self, host, user, passwd, port=22, lf_home="/home/lanforge"):
        self.host = host
        self.user = user
        self.passwd = passwd
        self.port = port
        self.lf_home = lf_home

    def _connect(self):
        try:
            import paramiko
        except ImportError:
            logger.error("Changing realm/resource needs the 'paramiko' package: pip install paramiko")
            exit(1)
        logging.getLogger("paramiko").setLevel(logging.WARNING)
        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        client.connect(self.host, port=self.port, username=self.user, password=self.passwd,
                       timeout=20, allow_agent=False, look_for_keys=False)
        return client

    def run(self, cmd, timeout=120):
        """Run a command as root on the LANforge system; return (exit status, output)."""
        if self.user != "root":
            cmd = "echo {} | sudo -S -p '' bash -c {}".format(shlex.quote(self.passwd), shlex.quote(cmd))
        client = self._connect()
        try:
            _, stdout, stderr = client.exec_command(cmd, timeout=timeout)
            out = stdout.read().decode(errors="ignore") + stderr.read().decode(errors="ignore")
            return stdout.channel.recv_exit_status(), out
        finally:
            client.close()

    def read_config(self):
        """Return <lf_home>/config.values as a dict."""
        rc, out = self.run("cat {}/config.values".format(shlex.quote(self.lf_home)))
        if rc != 0:
            raise RuntimeError("could not read {}/config.values: {}".format(self.lf_home, out.strip()))
        values = {}
        for line in out.splitlines():
            key, _, val = line.strip().partition(" ")
            if key:
                values[key] = val.strip()
        return values

    def apply(self, settings):
        """Feed settings to the text-mode lfconfig, then 'config' to save them.

        This stops LANforge on that system; start it again with start_lanforge().
        """
        script = "".join("{} {}\n".format(k, v) for k, v in settings.items()) + "config\n"
        cmd = "cd {} && printf %s {} | ./lfconfig".format(shlex.quote(self.lf_home), shlex.quote(script))
        return self.run(cmd, timeout=300)

    def start_lanforge(self):
        """Start LANforge detached from the SSH session, so it keeps running after we disconnect."""
        cmd = ("cd {} && nohup setsid ./serverctl.bash start > /tmp/lf_serverctl_start.log 2>&1 "
               "< /dev/null &").format(shlex.quote(self.lf_home))
        return self.run(cmd, timeout=30)

    def lanforge_running(self):
        rc, _ = self.run("pgrep -f btserver > /dev/null")
        return rc == 0


def lf_reconfig_settings(args):
    """lfconfig settings requested on the command line, in lfconfig's own option names."""
    settings = {}
    if args.lf_realm is not None:
        settings["realm"] = args.lf_realm
    if args.lf_resource is not None:
        settings["resource"] = args.lf_resource
    return settings


def lf_reconfig_prepare(args, api):
    """Pick the SSH host, check the login and read its current lfconfig values."""
    host = args.ssh_host
    if not host:
        # Default: the LANforge system that owns the radio the station is created on.
        shelf, resource, *nil = LFUtils.name_to_eid(args.radio)
        response = api.json_get("/resource/{}/{}?fields=ctrl-ip,hostname".format(shelf, resource))
        info = (response or {}).get("resource", {})
        host = info.get("ctrl-ip")
        if not host:
            logger.error("Could not look up the IP of resource %s.%s on the manager; give it with --ssh_host",
                         shelf, resource)
            exit(1)
        logger.info("lfconfig target: resource %s.%s (%s, %s)", shelf, resource, info.get("hostname"), host)

    lfc = LFConfigSSH(host=host, user=args.ssh_user, passwd=args.ssh_passwd,
                      port=args.ssh_port, lf_home=args.lf_home)
    try:
        current = lfc.read_config()
    except Exception as e:
        logger.error("SSH to %s@%s failed: %s", args.ssh_user, host, e)
        exit(1)
    logger.info("Current lfconfig on %s: realm=%s resource=%s mode=%s", host,
                current.get("realm"), current.get("first_client"), current.get("mode"))
    lfc.current = current
    # Decide by what the target is, not by its IP: a 'resource' system can be moved freely
    # (even when it is also the --mgr host), but one in 'both' or 'manager' mode runs a
    # manager, and lfconfig there would take its whole cluster down.
    mode = current.get("mode")
    if mode == "resource":
        logger.info("%s is in 'resource' mode: realm/resource will be changed before the station is created", host)
        return lfc
    logger.warning("%s is in '%s' mode, not 'resource', so it is not reconfigured. "
                   "Skipping the realm/resource change; the station is still created.", host, mode)
    return None


def _resource_entries(response):
    """Resource entries from /resource/list as {eid: info}; one known resource comes back unlisted."""
    response = response or {}
    if "resource" in response:
        single = response["resource"]
        return {single.get("eid"): single}
    entries = {}
    for entry in response.get("resources", []):
        entries.update(entry)
    return entries


def _live_resource(api, eid, host):
    """True if the manager lists eid, at host, and not as a phantom."""
    try:
        info = _resource_entries(api.json_get("/resource/list?fields=eid,ctrl-ip,phantom")).get(eid)
    except Exception:
        return False  # the manager may be the system that is restarting
    return bool(info) and info.get("ctrl-ip") == host and not info.get("phantom")


def lf_reconfig_run(args, lfc, api):
    """Apply realm/resource with lfconfig, restart LANforge and wait for it to rejoin --mgr.

    Returns the resource ID it is back under, or None on failure.
    """
    settings = lf_reconfig_settings(args)
    logger.info("Running lfconfig on %s with: %s", lfc.host,
                ", ".join("{} {}".format(k, v) for k, v in settings.items()))
    try:
        rc, out = lfc.apply(settings)
    except Exception as e:
        logger.error("lfconfig over SSH failed: %s", e)
        return None
    logger.debug(out)
    for line in out.splitlines():
        if "ERROR" in line:
            logger.warning("lfconfig: %s", line.strip())
    # A rejected value shows up below as a config.values mismatch.
    if rc != 0 or "not yet valid" in out:
        logger.error("lfconfig output:\n%s", out[-3000:])
        logger.error("lfconfig did not accept the new settings (exit status %s)", rc)
        return None

    new_values = lfc.read_config()
    wrong = {k: (v, new_values.get(lfc.CONFIG_KEYS[k])) for k, v in settings.items()
             if str(new_values.get(lfc.CONFIG_KEYS[k])) != str(v)}
    if wrong:
        logger.error("config.values does not have the requested values (wanted, got): %s", wrong)
        return None
    logger.info("PASSED: lfconfig saved: %s", ", ".join("{} {}".format(k, v) for k, v in settings.items()))

    old_eid = "1.{}".format(lfc.current.get("first_client"))
    new_resource = int(new_values.get("first_client"))
    new_eid = "1.{}".format(new_resource)

    # lfconfig has stopped LANforge there. Let the manager notice it is gone before starting
    # it again, so the old entry is not mistaken for it having come back.
    deadline = time.time() + 60
    while time.time() < deadline and _live_resource(api, old_eid, lfc.host):
        time.sleep(3)

    logger.info("Starting LANforge on %s", lfc.host)
    lfc.start_lanforge()

    # The resource only rejoins this manager if its realm matches the manager's realm.
    deadline = time.time() + args.lf_restart_timeout
    while time.time() < deadline:
        time.sleep(10)
        if _live_resource(api, new_eid, lfc.host):
            logger.info("PASSED: LANforge on %s is back on the manager as resource %s", lfc.host, new_eid)
            return new_resource
        logger.info("Waiting for %s to rejoin the manager as resource %s...", lfc.host, new_eid)

    if lfc.lanforge_running():
        logger.error("LANforge is running on %s but it has not joined the manager at %s as %s within %ss "
                     "(is its realm the same as the manager's?). Cannot create the station.",
                     lfc.host, args.mgr, new_eid, args.lf_restart_timeout)
    else:
        _, log = lfc.run("tail -20 /tmp/lf_serverctl_start.log")
        logger.error("serverctl.bash start output:\n%s", log)
        logger.error("LANforge is not running on %s after the restart", lfc.host)
    return None


# --------------------------------------------------------------------------- --radio auto
#
# Bands per radio, ported from the LANforge Manager WebUI (radioBands.js,
# getSupportedBandsForRadio), so both pick radios the same way.
AUTO_RADIO = "auto"
EXACT_MODE_BANDS = {
    "802.11abgn": {2.4, 5}, "802.11abgn-ac": {2.4, 5}, "802.11an-ac": {5}, "802.11bgn-ac": {2.4},
    "802.11bgn-be": {2.4}, "802.11an-be": {5}, "802.11a-be": {6},
}
TRI_BAND_DRIVER_HINTS = ("ax210", "be200", "mt7916", "mt7921", "mt7922", "mt7925", "mt7996")


def is_auto_radio(radio):
    return str(LFUtils.name_to_eid(radio)[2]).lower() == AUTO_RADIO


def radio_bands(info):
    """Bands (2.4, 5, 6 GHz) a station on this radio can use; empty if unknown.
    A sub-phy of a multi-band chip (it has a parent dev, e.g. mt7996 wiphy3/4/5) is
    fixed to the band it is tuned to, when that is known."""
    if str(info.get("parent dev") or "").strip():
        try:
            freq = float(info.get("frequency") or 0)
        except (TypeError, ValueError):
            freq = 0
        if 2400 <= freq < 2500:
            return {2.4}
        if 4900 <= freq < 5925:
            return {5}
        if 5925 <= freq <= 7125:
            return {6}
    mode = str(info.get("capabilities") or "").lower().strip()
    driver = str(info.get("driver") or "").lower()
    tri_band = not re.search(r"\bmtk?7990", driver) and any(h in driver for h in TRI_BAND_DRIVER_HINTS)
    if not mode:
        return set()
    if mode in EXACT_MODE_BANDS:
        return set(EXACT_MODE_BANDS[mode])
    if "6e" in mode or "6ghz" in mode:
        return {2.4, 5, 6}
    if mode in ("802.11abgn-acax", "802.11abgn-ax", "802.11abgn-be"):
        return {2.4, 5, 6} if tri_band else {2.4, 5}
    if tri_band and ("ax" in mode or "be" in mode):
        return {2.4, 5, 6}
    return set()


def free_station_slots(info):
    """Free station slots on a radio; None if unknown (max_sta 0), very large if unlimited (-1)."""
    try:
        max_sta = int(info.get("max_sta"))
    except (TypeError, ValueError):
        return None
    if max_sta == 0:
        return None
    if max_sta < 0:
        return 1 << 20
    return max_sta - int(info.get("stations_up") or 0) - int(info.get("stations_down") or 0)


def auto_radio_candidates(api, shelf, resource, security="open", num_sta=1, band_pref=None):
    """Radios on shelf.resource to try for --radio auto, best first.

    Skipped: phantom radios, combined (MLO) phys that other radios hang off, radios
    without room for num_sta more stations, and 6 GHz-only radios unless the
    security is WPA3 (6 GHz requires it). Order: the --initial_band_pref band if
    given, else 5 GHz, then 2.4, then 6; then the most free station slots (an Intel
    BE200 takes a single station, an MT7996 sub-phy dozens).
    """
    prefix = "{}.{}.".format(shelf, resource)
    status = api.json_get("/radiostatus/all") or {}
    radios = {eid: dict(info) for eid, info in status.items()
              if isinstance(info, dict) and eid.startswith(prefix)}
    ports = api.json_get("/port/{}/{}/list?fields=alias,parent+dev".format(shelf, resource)) or {}
    rows = ports.get("interfaces") or []
    if "interface" in ports:
        rows = [{"{}{}".format(prefix, ports["interface"].get("alias", "")): ports["interface"]}]
    for row in rows:
        for eid, info in row.items():
            if eid in radios:
                radios[eid]["parent dev"] = (info or {}).get("parent dev", "")

    combined = {str(info.get("parent dev") or "").strip() for info in radios.values()} - {""}
    preferred = {"2.4GHz": 2.4, "5GHz": 5, "6GHz": 6}.get(band_pref or "")
    order = [preferred] if preferred else []
    order += [b for b in (5, 2.4, 6) if b not in order]
    wpa3 = str(security or "").lower() == "wpa3"

    ranked = []
    for eid, info in radios.items():
        name = eid.split(".")[-1]
        if info.get("phantom") or name in combined:
            continue
        bands = radio_bands(info)
        usable = bands if wpa3 else bands - {6}
        if bands and not usable:
            continue                        # 6 GHz only, and the network is not WPA3
        slots = free_station_slots(info)
        if slots is not None and slots < num_sta:
            continue
        rank = min((order.index(b) for b in usable), default=len(order))
        ranked.append((rank, -(slots if slots is not None else 0), name, sorted(usable), slots))
    ranked.sort()
    for _, _, name, bands, slots in ranked:
        logger.info("  candidate %s%s: bands %s GHz, free station slots %s", prefix, name,
                    "/".join(str(b) for b in bands) or "?",
                    "unlimited" if slots and slots >= 1 << 20 else slots if slots is not None else "?")
    return ["{}{}".format(prefix, name) for _, _, name, _, _ in ranked]


def wait_for_radio(api, radio, timeout=120):
    """Wait until the manager reports the radio port (after a resource restart).
    For --radio <shelf>.<resource>.auto, wait for any radio on that resource."""
    shelf, resource, name, *nil = LFUtils.name_to_eid(radio)
    prefix = "{}.{}.".format(shelf, resource)
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if str(name).lower() == AUTO_RADIO:
                status = api.json_get("/radiostatus/all") or {}
                if any(isinstance(v, dict) and k.startswith(prefix) and not v.get("phantom")
                       for k, v in status.items()):
                    return True
            else:
                response = api.json_get("/port/{}/{}/{}?fields=alias,phantom".format(shelf, resource, name))
                info = (response or {}).get("interface")
                if info and not info.get("phantom"):
                    return True
        except Exception:
            pass
        logger.info("Waiting for radio %s to appear...", radio)
        time.sleep(5)
    return False


def parse_args():
    """Parse CLI arguments."""
    parser = LFCliBase.create_basic_argparse(  # see create_basic_argparse in ../py-json/LANforge/lfcli_base.py
        prog="create_station.py",
        formatter_class=argparse.RawTextHelpFormatter,
        epilog="Create stations",
        description=r"""\
NAME:       create_station.py

PURPOSE:    Create and configure one or more of WiFi stations ports using the
            specified parent radio.

NOTES:      This script is intended to only create and configure stations. See other scripts
            like 'test_l3.py' to create and run tests.

            By default, the script will also attempt to connect the WiFi stations as configured
            unless the '--create_admin_down' argument is specified.

            --mode <mode_num>
                Set the station WiFi mode (e.g. to configure a 802.11be radio as 802.11ax)
                See the 'add_sta' command's mode option in the CLI documentation for
                available mode settings. Link here: http://www.candelatech.com/lfcli_ug.php#add_sta

            --station_flags  <station_flags>
                Comma-separated list of flags to configure the station with (e.g. 'ht160_enable,disable_sgi'
                to enable 160MHz channel usage and disable 802.11ac short guard interval (SGI), respectively).
                Note that other options like '--security' configure authentication-based station flags.
                See the 'add_sta' command's 'flags' option in the CLI documentation for available options.
                Link here: http://www.candelatech.com/lfcli_ug.php#add_sta

            --aux_mgt / --aux_mgt_lite
                Enable the 'Aux mgt' and/or 'Aux mgt lite' port flags on the created station
                (set_port current_flags + interest 'aux_mgt'). Aux mgt lite only takes effect
                with Aux mgt, so '--aux_mgt_lite' also enables '--aux_mgt'. Only one admin-up
                Aux mgt port is allowed per resource, so use '--num_stations 1'.
                For Aux mgt lite, the LANforge system must also have lfconfig 'bind_mgt' set
                (or the file /home/lanforge/LF_VRF_ISOLATE) and the server restarted.

            --static_ip / --netmask / --gateway / --dns_servers
                Give the station(s) a static IPv4 address instead of DHCP. With more than one
                station, each gets the next address (e.g. .50, .51, .52).

            --lf_realm / --lf_resource
                First, before the station is created: SSH to the LANforge system (default: the
                resource that owns --radio, user root / password lanforge), run the text-mode
                lfconfig to change its realm and/or resource ID, restart LANforge there and wait
                for it to rejoin the manager. The station is then created on the new resource ID
                (--radio 1.3.wiphy4 with --lf_resource 5 creates it on 1.5.wiphy4).
                Its setup mode is checked first: only a system in 'resource' mode is changed.
                One in 'both' or 'manager' mode runs a manager, so the change is skipped with a
                warning and the station is still created.
                There is no REST/CLI API for these: they are lfconfig start-up settings.

            --country_code 840
                United States   :   840     |       Dominican Rep   :   214     |      Japan (JE2)     :   397     |      Portugal        :   620
                Albania         :   8       |       Ecuador         :   218     |      Jordan          :   400     |      Pueto Rico      :   630
                Algeria         :   12      |       Egypt           :   818     |      Kazakhstan      :   398     |      Qatar           :   634
                Argentina       :   32      |       El Salvador     :   222     |      North Korea     :   408     |      Romania         :   642
                Bangladesh      :   50      |       Estonia         :   233     |      South Korea     :   410     |      Russia          :   643
                Armenia         :   51      |       Finland         :   246     |      South Korea     :   411     |      Saudi Arabia    :   682
                Australia       :   36      |       France          :   250     |      Kuwait          :   414     |      Singapore       :   702
                Austria         :   40      |       Georgia         :   268     |      Latvia          :   428     |      Slovak Republic :   703
                Azerbaijan      :   31      |       Germany         :   276     |      Lebanon         :   422     |      Slovenia        :   705
                Bahrain         :   48      |       Greece          :   300     |      Liechtenstein   :   438     |      South Africa    :   710
                Barbados        :   52      |       Guatemala       :   320     |      Lithuania       :   440     |      Spain           :   724
                Belarus         :   112     |       Haiti           :   332     |      Luxembourg      :   442     |      Sweden          :   752
                Belgium         :   56      |       Honduras        :   340     |      Macau           :   446     |      Switzerland     :   756
                Belize          :   84      |       Hong Kong       :   344     |      Macedonia       :   807     |      Syria           :   760
                Bolivia         :   68      |       Hungary         :   348     |      Malaysia        :   458     |      Taiwan          :   158
                BiH             :   70      |       Iceland         :   352     |      Mexico          :   484     |      Thailand        :   764
                Brazil          :   76      |       India           :   356     |      Monaco          :   492     |      Trinidad &Tobago:   780
                Brunei          :   96      |       Indonesia       :   360     |      Morocco         :   504     |      Tunisia         :   788
                Bulgaria        :   100     |       Iran            :   364     |      Netherlands     :   528     |      Turkey          :   792
                Canada          :   124     |       Ireland         :   372     |      Aruba           :   533     |      U.A.E.          :   784
                Chile           :   152     |       Israel          :   376     |      New Zealand     :   554     |      Ukraine         :   804
                China           :   156     |       Italy           :   380     |      Norway          :   578     |      United Kingdom  :   826
                Colombia        :   170     |       Jamaica         :   388     |      Oman            :   512     |      Uruguay         :   858
                Costa Rica      :   188     |       Japan           :   392     |      Pakistan        :   586     |      Uzbekistan      :   860
                Croatia         :   191     |       Japan (JP1)     :   393     |      Panama          :   591     |      Venezuela       :   862
                Cyprus          :   196     |       Japan (JP0)     :   394     |      Peru            :   604     |      Vietnam         :   704
                Czech Rep       :   203     |       Japan (JP1-1)   :   395     |      Philippines     :   608     |      Yemen           :   887
                Denmark         :   208     |       Japan (JE1)     :   396     |      Poland          :   616     |      Zimbabwe        :   716

            --no_pre_cleanup
                Disables station cleanup before creation of stations. Default behavior will remove any existing stations.

            --cleanup
                Add this flag to clean up stations after creation

            --eap_method <eap_method>
                EAP method used by station in authentication.
                See the 'set_wifi_extra' command's 'eap' option in the CLI documentation for available options.
                Link here: http://www.candelatech.com/lfcli_ug.php#set_wifi_extra

            --key_mgmt <protocol>
                Key management protocol used by the station in authentication.

            --pairwise_cipher <cipher>
                Pairwise cipher used by station in authentication.
                See the 'set_wifi_extra' command's 'pairwise' option in the CLI documentation for available options.
                Link here: http://www.candelatech.com/lfcli_ug.php#set_wifi_extra

            --groupwise_cipher <cipher>
                Groupwise cipher used by station in authentication.
                See the 'set_wifi_extra' command's 'groupwise' option in the CLI documentation for available options.
                Link here: http://www.candelatech.com/lfcli_ug.php#set_wifi_extra

            --eap_identity <eap_identity>
                EAP identity (i.e. username) used by the station in authentication.

            --eap_password <eap_password>
                EAP password used by the station in authentication.

            --pk_passwd <password>
                Private key password used by the station in authentication. Required for TLS-based authentication.

            --ca_cert <path_to_certificate>
                Path to Certificate authority certificate used by the station in authentication.
                Required for TLS-based authentication.
                Note this is the path on the LANforge system where this station will be created.

            --private_key <path_to_private_key>
                Path to private key used by the station in authentication. Required for TLS-based authentication.
                Note this is the path on the LANforge system where this station will be created.

EXAMPLE:    # Create a single station
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.1.wiphy1 \
                --ssid      <ssid> \
                --passwd    <password> \
                --security  wpa2

            # Let the script pick the radio on resource 1.7 ('auto' alone means 1.1.auto).
            # It tries the usable radios, best first, until the station gets an IP.
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.7.auto \
                --ssid      <ssid> \
                --passwd    <password> \
                --security  wpa2

            # Create multiple stations with initial band preference 5G
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.1.wiphy1 \
                --ssid      <ssid> \
                --passwd    <password> \
                --security  wpa2 \
                --num_stations 10 \
                --initial_band_pref 5G

            # Create multiple stations
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --num_stations  10

            # Create a multiple stations, all associated to specific BSSID
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.1.wiphy1 \
                --ssid      <ssid> \
                --bssid     <bssid> \
                --passwd    <password> \
                --security  wpa2

            # Create a multiple stations with specific numbering scheme
            # In this example, create five stations with names of the format: "sta1000", "sta1001", "sta1002", etc.
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --start_id      1000 \
                --num_stations  5

            # Create a station, configuring radio settings like antenna, channel, etc.
            # In this example, configure radio to use antennas (2x2 station) and channel 6
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --radio_antenna 2 \
                --radio_channel 6

            # Create a station, configuring the station to be a specific WiFi mode
            # (e.g. configuring an 802.11ax-capable radio to create an 802.11ac station)
            # See the 'add_sta' command's mode option in the CLI documentation for
            # available mode settings. Link here: http://www.candelatech.com/lfcli_ug.php#add_sta
            ./create_station.py \
                --mgr       <lanforge ip> \
                --radio     1.1.wiphy1 \
                --ssid      <ssid> \
                --passwd    <password> \
                --security  wpa2 \
                --mode      6

            # Create a station, configuring specific station flags
            # In this example, enable 160MHz channels and disable 802.11ac short guard interval (SGI).
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --radio_antenna 2 \
                --radio_channel 6 \
                --station_flags "ht160_enable,disable_sgi"

            # Create a station using TLS-based enterprise authentication
            # Note that paths are paths on the LANforge system where the station will be created.
            ./create_station.py \
                --mgr               <lanforge ip> \
                --radio             1.1.wiphy1 \
                --ssid              <ssid> \
                --security          <wpa2|wpa3> \
                --key_mgmt          <key_mgmt> \
                --pairwise_cipher   <cipher> \
                --groupwise_cipher  <cipher> \
                --eap_method        TLS \
                --eap_identity      <username> \
                --eap_password      <password> \
                --pk_passwd         <password> \
                --private_key       <path> \
                --ca_cert           <path>

            # Create a station using TTLS-based enterprise authentication
            ./create_station.py \
                --mgr               <lanforge ip> \
                --radio             1.1.wiphy1 \
                --ssid              <ssid> \
                --security          <wpa2|wpa3> \
                --key_mgmt          <TTLS|PEAP> \
                --pairwise_cipher   <cipher> \
                --groupwise_cipher  <cipher> \
                --eap_method        TTLS \
                --eap_identity      <username> \
                --eap_password      <password>

            #    Create station specifying a custom 'wpa_supplicant' config command
            #    In this example, specify a background scanning 'wpa_supplicant' command, useful for roaming.
            #    Here, the background scan is configured to a threshold of -65 dBm RSSI with a short and long interval of 50 and 300 seconds.
            #    See 'man wpa_supplicant.conf' for more information.
            ./create_station.py \
                --mgr               <lanforge ip> \
                --radio             1.1.wiphy1 \
                --ssid              <ssid> \
                --passwd            <password> \
                --security          wpa2 \
                --custom_wifi_cmd   'bgscan="simple:50:-65:300"'

            #    Create station with bw 320 need to also enable 160
            ./create_station.py\
                --mgr 192.168.102.197\
                --radio 1.1.wiphy11\
                --ssid TP-Link_CE22_6G\
                --passwd 79814096\
                --station_flags "be320-enable,ht160_enable"\
                --security wpa3\
                --num_stations 1

            # Clustered setup: create a station on the first resource's radio (1.1.wiphy0)
            # with the 'Aux mgt' and 'Aux mgt lite' port flags enabled
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.1.wiphy0 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --num_stations  1 \
                --aux_mgt \
                --aux_mgt_lite

            # First move resource 1.3 to realm 62 / resource 5 over SSH (root / lanforge),
            # restarting LANforge on it, then create the station on 1.5.wiphy1
            ./create_station.py \
                --mgr           <lanforge ip> \
                --radio         1.3.wiphy1 \
                --ssid          <ssid> \
                --passwd        <password> \
                --security      wpa2 \
                --num_stations  1 \
                --aux_mgt \
                --aux_mgt_lite \
                --static_ip     192.168.200.50/24 \
                --gateway       192.168.200.1 \
                --lf_realm      62 \
                --lf_resource   5

SCRIPT_CLASSIFICATION:
            Creation

SCRIPT_CATEGORIES:
            Functional

STATUS:     Functional

VERIFIED_ON:
            9-JUN-2023,
            GUI Version:  5.4.6
            Kernel Version: 5.19.17+

LICENSE:    Free to distribute and modify. LANforge systems must be licensed.
            Copyright (C) 2020-2026 Candela Technologies Inc

INCLUDE_IN_README:
            False
""")
    parser.add_argument('--start_id',
                        type=int,
                        help='Specify the station starting id \n e.g: --start_id <value> default 0',
                        default=0)
    parser.add_argument("--prefix",
                        type=str,
                        help="Station prefix. Default: \'sta\'",
                        default="sta")
    parser.add_argument("--create_admin_down",
                        help='Create ports in admin down state.',
                        action='store_true')
    parser.add_argument("--bssid",
                        type=str,
                        help="AP BSSID. For example, \"00:00:00:00:00:00\".",
                        default="DEFAULT")  # TODO: Fix 'null' when not set issue (REST server-side issue)
    parser.add_argument('--mode',
                        help='Mode for your station (as a number)',
                        default=0)
    parser.add_argument('--station_flags',
                        '--station_flag',
                        dest='station_flags',
                        help='station flags to add. eg: --station_flags ht40_disable',
                        required=False,
                        default=None)
    parser.add_argument("--mac_pattern",
                        help="MAC randomization pattern for created stations. "
                             "In full MAC address pattern, the \'*\' indicates "
                             "randomizable characters. Most users will not adjust "
                             "this option. Note that this does not explicitly set "
                             "the locally-administered address bit.",
                        default="xx:xx:xx:*:*:xx")
    parser.add_argument("--radio_antenna",
                        help='Number of spatial streams: \n'
                        ' default = -1 \n'
                        ' 0 Diversity (All) \n'
                        ' 1 Fixed-A (1x1) \n'
                        ' 4 AB (2x2) \n'
                        ' 7 ABC (3x3) \n'
                        ' 8 ABCD (4x4) \n'
                        ' 9 (8x8) \n',
                        default='0')
    parser.add_argument("--radio_channel",
                        help='Radio Channel: \n'
                        ' default: AUTO \n'
                        ' e.g:   --radio_channel 6 (2.4G) \n'
                        '\t--radio_channel 36 (5G) \n',
                        default='AUTO')
    parser.add_argument("--radio_tx_power",
                        help='Radio tx-power \n'
                        ' default: AUTO system defaults',
                        default='AUTO')
    parser.add_argument("--country_code",
                        help='Radio Country Code:\n'
                             'e.g: \t--country_code 840')
    parser.add_argument("--eap_method",
                        type=str,
                        help='Enter EAP method e.g: TLS')
    parser.add_argument("--eap_identity",
                        "--radius_identity",
                        dest="eap_identity",
                        type=str,
                        help="This is synonymous with the RADIUS username.")
    parser.add_argument("--eap_anonymous_identity",
                        type=str,
                        help="",
                        default="[BLANK]")  # TODO: Fix root cause of 'null' when not set issue (REST server-side issue)
    parser.add_argument("--eap_password",
                        "--radius_passwd",
                        dest="eap_password",
                        type=str,
                        help="This is synonymous with the RADIUS user's password.")
    parser.add_argument("--eap_phase1",
                        type=str,
                        help="EAP Phase 1 (outer authentication, i.e. TLS tunnel) parameters.\n"
                             "For example, \"peapver=0\" or \"peapver=1 peaplabel=1\".\n"
                             "Some WPA Enterprise setups may require \"auth=MSCHAPV2\"",
                        default="[BLANK]")  # TODO: Fix root cause of 'null' when not set issue (REST server-side issue)
    parser.add_argument("--eap_phase2",
                        type=str,
                        help="EAP Phase 2 (inner authentication) parameters.\n"
                             "For example, \"autheap=MSCHAPV2 autheap=MD5\" for EAP-TTLS.",
                        default="[BLANK]")  # TODO: Fix root cause of 'null' when not set issue (REST server-side issue)
    parser.add_argument("--pk_passwd",
                        type=str,
                        help='Enter the private key password')
    parser.add_argument("--ca_cert",
                        type=str,
                        help='Enter path for certificate e.g: /home/lanforge/ca.pem')
    parser.add_argument("--private_key",
                        type=str,
                        help='Enter private key path e.g: /home/lanforge/client.p12')
    parser.add_argument("--key_mgmt",
                        type=str,
                        help="Authentication key management. Combinations are supported.\n")
    parser.add_argument("--pairwise_cipher",
                        help='Pairwise Ciphers\n'
                             'DEFAULT\n'
                             'CCMP\n'
                             'TKIP\n'
                             'NONE\n'
                             'CCMP-TKIP\n'
                             'CCMP-256\n'
                             'GCMP\n'
                             'GCMP-256\n'
                             'CCMP/GCMP-256',
                             default='[BLANK]')
    parser.add_argument("--groupwise_cipher",
                        help='Groupwise Ciphers\n'
                             'DEFAULT\n'
                             'CCMP\n'
                             'TKIP\n'
                             'WEP104\n'
                             'WEP40\n'
                             'GTK_NOT_USED\n'
                             'GCMP-256\n'
                             'CCMP-256\n'
                             'GCMP/CCMP-256\n'
                             'ALL',
                        default='[BLANK]')
    parser.add_argument("--no_pre_cleanup",
                        help='Add this flag to stop cleaning up before station creation',
                        action='store_true')
    parser.add_argument("--cleanup",
                        help='Add this flag to clean up stations after creation',
                        action='store_true')
    parser.add_argument("--custom_wifi_cmd",
                        help="Mention the custom wifi command.")
    parser.add_argument("--auto_radio_tries",
                        type=int,
                        default=3,
                        help="With --radio <shelf>.<resource>.auto: how many radios to try, best first,\n"
                             "until the stations get IPs (default 3)")
    parser.add_argument("--initial_band_pref",
                        type=str,
                        choices=["2.4GHz", "5GHz", "6GHz"],
                        help="Specify the initial band preference for created stations 2.4GHz, 5GHz or 6GHz")
    parser.add_argument("--aux_mgt",
                        help="Enable the 'Aux mgt' (Auxiliary-Management) port flag on the created station.\n"
                             "Only one admin-up Aux mgt port is allowed per resource.",
                        action='store_true')
    parser.add_argument("--aux_mgt_lite",
                        help="Enable the 'Aux mgt lite' port flag on the created station.\n"
                             "It only takes effect with Aux mgt, so this also enables --aux_mgt.",
                        action='store_true')

    sip = parser.add_argument_group(
        "static IPv4",
        "Give the created station(s) a static IPv4 address instead of using DHCP.\n"
        "With --num_stations > 1, each station gets the next address.")
    sip.add_argument("--static_ip",
                     help="IPv4 address, e.g. 192.168.200.50 or 192.168.200.50/24")
    sip.add_argument("--netmask",
                     help="Netmask, e.g. 255.255.255.0 (not needed if --static_ip has a /prefix)")
    sip.add_argument("--gateway",
                     help="Default gateway, e.g. 192.168.200.1 (optional)")
    sip.add_argument("--dns_servers",
                     help="DNS servers, comma-separated, e.g. 8.8.8.8,1.1.1.1 (optional)")

    lfc = parser.add_argument_group(
        "lfconfig (realm / resource) over SSH",
        "First, before any station is created: change the realm and/or resource ID of a\n"
        "LANforge system over SSH, restart LANforge there and wait for it to rejoin --mgr.\n"
        "The station is then created on the new resource ID (e.g. --radio 1.3.wiphy4 with\n"
        "--lf_resource 5 creates it on 1.5.wiphy4). --lf_realm or --lf_resource turns this on.\n"
        "By default the target is the resource that owns --radio. If its setup mode is not\n"
        "'resource' (i.e. 'both' or 'manager'), the change is skipped with a warning\n"
        "and the station is still created.")
    lfc.add_argument("--lf_realm", type=int,
                     help="New realm, 1-255 (255 = stand-alone, never clusters).")
    lfc.add_argument("--lf_resource", type=int,
                     help="New resource ID, 1-511. Must be unique within the realm.")
    lfc.add_argument("--ssh_host",
                     help="LANforge system to reconfigure. Default: ctrl-ip of the --radio resource.\n"
                          "Systems in 'both' or 'manager' mode are never reconfigured.")
    lfc.add_argument("--ssh_user", default="root",
                     help="SSH user, root or lanforge (lanforge uses sudo). Default: root")
    lfc.add_argument("--ssh_passwd", default="lanforge",
                     help="SSH password. Default: lanforge")
    lfc.add_argument("--ssh_port", type=int, default=22,
                     help="SSH port. Default: 22")
    lfc.add_argument("--lf_home", default="/home/lanforge",
                     help="LANforge install directory on that system. Default: /home/lanforge")
    lfc.add_argument("--lf_restart_timeout", type=int, default=300,
                     help="Seconds to wait for the resource to rejoin the manager. Default: 300")

    return parser.parse_args()


def validate_args(args):
    """Validate CLI arguments."""
    if args.radio is None:
        logger.error("--radio required")
        exit(1)

    if args.aux_mgt_lite and not args.aux_mgt:
        # The server ignores Aux mgt lite unless Aux mgt is also set.
        logger.info("--aux_mgt_lite needs Aux mgt to take effect; enabling --aux_mgt as well")
        args.aux_mgt = True

    args.static_ips = None
    args.static_netmask = None
    if args.static_ip:
        try:
            if "/" in args.static_ip:
                if args.netmask:
                    logger.error("Give the mask either as a /prefix in --static_ip or with --netmask, not both")
                    exit(1)
                iface = ipaddress.IPv4Interface(args.static_ip)
            elif args.netmask:
                iface = ipaddress.IPv4Interface("{}/{}".format(args.static_ip, args.netmask))
            else:
                logger.error("--static_ip needs a netmask: use --netmask or a /prefix, e.g. 192.168.200.50/24")
                exit(1)
        except ValueError as e:
            logger.error("Bad --static_ip/--netmask: %s", e)
            exit(1)
        net = iface.network
        count = int(args.num_stations) if args.num_stations else 1
        ips = [iface.ip + i for i in range(max(count, 1))]
        bad = [str(ip) for ip in ips
               if ip not in net or (net.prefixlen < 31 and ip in (net.network_address, net.broadcast_address))]
        if bad:
            logger.error("Static IPs outside the usable range of %s: %s", net, ", ".join(bad))
            exit(1)
        if args.gateway:
            try:
                gw = ipaddress.IPv4Address(args.gateway)
            except ValueError as e:
                logger.error("Bad --gateway: %s", e)
                exit(1)
            if gw not in net:
                logger.error("--gateway %s is not in %s", gw, net)
                exit(1)
            if gw in ips:
                logger.error("--gateway %s is also one of the station addresses", gw)
                exit(1)
        args.static_ips = [str(ip) for ip in ips]
        args.static_netmask = str(net.netmask)
    elif args.netmask or args.gateway or args.dns_servers:
        logger.error("--netmask/--gateway/--dns_servers need --static_ip")
        exit(1)

    if args.lf_realm is not None and not 1 <= args.lf_realm <= 255:
        logger.error("--lf_realm must be 1-255")
        exit(1)
    if args.lf_resource is not None and not 1 <= args.lf_resource <= 511:
        logger.error("--lf_resource must be 1-511")
        exit(1)

    if args.aux_mgt and args.num_stations is not None and int(args.num_stations) > 1:
        logger.error("--aux_mgt/--aux_mgt_lite: LANforge allows only one admin-up Aux mgt port per "
                     "resource, so use --num_stations 1")
        exit(1)

    # TODO: Revisit these requirements for other EAP methods. Should be mostly correct for EAP-TLS and EAP-TTLS
    if args.eap_method is not None:
        # Always require an EAP identity, whether it be set to 'anonymous' or a named user
        if args.eap_identity is None:
            logger.error("--eap_identity required")
            exit(1)

        # Default LANforge key management methods do not include EAP key management methods
        # so require user to specify desired method
        if args.key_mgmt is None:
            logger.error("Key management method required ('--key_mgmt'). "
                         "For example: 'WPA-EAP', 'WPA-EAP-SHA256', 'WPA-EAP-SUITE-B', "
                         "'WPA-EAP-SUITE-B-192', 'FT-EAP', 'FT-EAP-SHA384'")
            exit(1)

        if args.eap_method == 'TLS':
            if args.ca_cert is None:
                logger.error("CA certificate not specified ('--ca_cert')")
                exit(1)
            elif args.private_key is None:
                logger.error("Private key not specified ('--private_key')")
                exit(1)

            # TODO: Revisit this, possibly private key can have no password set so permit unset
            if args.pk_passwd is None:
                logger.warning("Private key password not specified ('--pk_passwd')")

        elif args.eap_password is None:
            # Don't need to check this for EAP-TLS
            logger.error("EAP password not specified ('--eap_password')")
            exit(1)

        # Only need to check WPA3 ciphers because user requests 802.1X authentication.
        # Personal WPA3 always uses SAE, so default '[BLANK]' is fine if ciphers
        # aren't specified.
        #
        # Security type comes in one of following formats (possibly capitalized),
        # so need to check if substring:
        #   'type'
        #   '<type1|type2>'
        if 'wpa3' in args.security or 'WPA3' in args.security:
            if args.pairwise_cipher == '[BLANK]':
                logger.error("Pairwise cipher not specified ('--pairwise_cipher')")
                exit(1)
            elif args.groupwise_cipher == '[BLANK]':
                logger.error("Groupwise cipher not specified ('--groupwise_cipher')")
                exit(1)


def main():
    """Create LANforge WiFi station port(s) using specified options."""
    args = parse_args()

    help_summary = "This script will create and configure one or more WiFi station ports " \
                   "using the single specified WiFi radio parent port."

    if args.help_summary:
        print(help_summary)
        exit(0)

    validate_args(args)

    # Configure logging
    logger_config = lf_logger_config.lf_logger_config()
    logger_config.set_level(level=args.log_level)
    logger_config.set_json(json_file=args.lf_logger_config_json)

    # Step 1: cluster. Change realm/resource on the target LANforge, restart it and wait for it
    # to rejoin the manager, before any station is created.
    if lf_reconfig_settings(args):
        api = LFCliBase(args.mgr, args.mgr_port)
        lfc = lf_reconfig_prepare(args, api)
        if lfc:
            new_resource = lf_reconfig_run(args, lfc, api)
            if new_resource is None:
                logger.error("Realm/resource change on %s failed; no station created", lfc.host)
                exit(1)
            shelf, resource, radio_name, *nil = LFUtils.name_to_eid(args.radio)
            # Follow the renumbering only if --radio is on the system that was renumbered.
            if str(resource) == str(lfc.current.get("first_client")) and int(resource) != new_resource:
                new_radio = "{}.{}.{}".format(shelf, new_resource, radio_name)
                logger.info("Resource %s.%s is now %s.%s: creating the station on %s",
                            shelf, resource, shelf, new_resource, new_radio)
                args.radio = new_radio
            if not wait_for_radio(api, args.radio):
                logger.error("Radio %s did not appear on the manager after the restart", args.radio)
                exit(1)

    # Step 2: station. With --radio <shelf>.<resource>.auto, try the usable radios best first.
    num_sta = 1
    if (args.num_stations is not None) and (int(args.num_stations) > 0):
        num_stations_converted = int(args.num_stations)
        num_sta = num_stations_converted

    if is_auto_radio(args.radio):
        shelf, resource, *nil = LFUtils.name_to_eid(args.radio)
        logger.info("Radio auto: looking for usable radios on %s.%s", shelf, resource)
        radios = auto_radio_candidates(LFCliBase(args.mgr, args.mgr_port), shelf, resource,
                                       security=args.security, num_sta=num_sta,
                                       band_pref=args.initial_band_pref)
        if not radios:
            logger.error("Radio auto: no usable radio with room for %s station(s) on %s.%s",
                         num_sta, shelf, resource)
            exit(1)
        radios = radios[:max(1, args.auto_radio_tries)]
        logger.info("Radio auto: will try %s", ", ".join(radios))
    else:
        radios = [args.radio]

    create_station = None
    for attempt, radio in enumerate(radios, 1):
        args.radio = radio
        if len(radios) > 1:
            logger.info("Radio auto: attempt %s of %s on %s", attempt, len(radios), radio)
        create_station = create_stations_on(args, num_sta)
        if create_station.passes():
            break
        if attempt < len(radios):
            logger.warning("Stations on %s did not come up; removing them and trying the next radio", radio)
            create_station.cleanup()

    if args.cleanup:
        create_station.cleanup()

    if create_station.passes():
        logger.info('Created %s stations on %s' % (num_sta, args.radio))
        create_station.exit_success()
    else:
        create_station.exit_fail()


def create_stations_on(args, num_sta):
    """Create num_sta stations on args.radio; returns the CreateStation (check passes())."""
    station_list = LFUtils.port_name_series(prefix=args.prefix,
                                            start_id=args.start_id,
                                            end_id=args.start_id + num_sta - 1,
                                            padding_number=10000,
                                            radio=args.radio)

    logger.info("Stations to create: {}".format(station_list))
    create_station = CreateStation(**vars(args),
                                   sta_list=station_list,
                                   up=(not args.create_admin_down),
                                   password=args.passwd,
                                   set_txo_data=None)

    if not args.no_pre_cleanup:
        create_station.cleanup()
    else:
        already_available_stations = create_station.get_station_list()
        if len(already_available_stations) > 0:
            used_indices = [int(station_id.split('sta')[1]) for station_id in already_available_stations]
            for new_station in station_list:
                if new_station in already_available_stations:
                    logger.error('Some stations are already existing in the LANforge from the given start id.')
                    logger.error('You can create stations from the start id {}'.format(max(used_indices) + 1))
                    exit(1)

    create_station.configure_sub_radios(mgr=args.mgr,
                                        radio=args.radio,
                                        antenna=args.radio_antenna)
    create_station.modify_radio(mgr=args.mgr,
                                radio=args.radio,
                                antenna=args.radio_antenna,
                                channel=args.radio_channel,
                                tx_power=args.radio_tx_power,
                                country_code=args.country_code)
    create_station.build()
    return create_station


if __name__ == "__main__":
    main()

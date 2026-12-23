-- The school list, brought up to date 2026-12-22 (Dave's logic sweep
-- order, item 5). NOT YET APPLIED as of 2026-12-22: run clean against a
-- local copy of the 640 production rows (995 after), and waiting on
-- Supabase's own confirmation prompt. Mark it applied here when it runs,
-- then run Recalculate All Matches in every org.
--
-- Where the facts came from: conference member tables and team pages
-- (Wikipedia, one page per conference), D3baseball's region directories,
-- NJCAA and NAIA conference sites, school sites, and for the MAAC the
-- league's own May 28, 2026 release. They were read through a search
-- tool's summary of each page, not by opening the page, because those
-- hosts are outside this workspace's network. About twenty schools and
-- the three name changes were checked again a second way and all held.
-- The page behind each fact is named beside it below.
--
-- To undo: the first number of each correction is what was on file; the
-- added schools are the rows with this file's profile_date.

begin;

-- 1. Corrections. Each one applies only if the row still holds the old value.
create temporary table fix (name text, field text, was text, now_ text) on commit drop;
insert into fix values
  ('Canisius', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('Fairfield', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('Manhattan University', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('Marist', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('Merrimack', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('Quinnipiac', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('Rider', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('Sacred Heart', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('Siena', 'conference', 'MAAC', 'Metro Conference'), -- https://gojaspers.com/news/2026/5/28/general-metro-atlantic-athletic-conference-announces-rebrand-to-the-metro-conference.aspx
  ('University of North Alabama', 'conference', null, 'United Athletic Conference'), -- wikipedia: United_Athletic_Conference
  ('University of North Alabama', 'location', null, 'Florence, AL'), -- wikipedia: United_Athletic_Conference
  ('Bronx Community College', 'division', 'JUCO', 'JUCO D3'), -- wikipedia: List_of_NJCAA_Division_III_schools
  ('Kingsborough Community College', 'division', 'JUCO', 'JUCO D3'), -- wikipedia: List_of_NJCAA_Division_III_schools
  ('Coastal Alabama Community College - North', 'division', 'JUCO', 'JUCO D2'), -- https://acccathletics.com/sports/bsb/2025-26/releases/20260425eq13jr
  ('Coastal Alabama Community College - South', 'division', 'JUCO', 'JUCO D1'), -- https://coastalcoyotessouth.com/news/2026/1/8/coastal-alabama-south-baseball-unveils-2026-schedule.aspx
  ('Southeast Community College', 'division', 'JUCO', 'JUCO D1'), -- https://catalog.southeast.edu/content.php?catoid=10&navoid=1255
  ('Bronx Community College', 'location', null, 'Bronx, NY'), -- wikipedia: List_of_NJCAA_Division_III_schools
  ('Coastal Alabama Community College - North', 'location', null, 'Monroeville, AL'), -- https://www.baseball-reference.com/bullpen/Coastal_Alabama_Community_College_North
  ('Coastal Alabama Community College - South', 'location', null, 'Bay Minette, AL'), -- https://accc.prestosports.com/sports/bsb/2022-23/releases/20230627dya7hi
  ('Kingsborough Community College', 'location', 'NY', 'Brooklyn, NY'), -- wikipedia: List_of_NJCAA_Division_III_schools
  ('Southeast Community College', 'location', null, 'Lincoln, NE'), -- https://thebaseballcube.com/content/college_summary/2026~NJCAA-Reg9
  ('Blinn College', 'location', null, 'Brenham, TX'), -- wikipedia: List_of_junior_college_football_programs_in_the_United_States
  ('Cloud County Community College', 'location', null, 'Concordia, KS'), -- wikipedia: List_of_NJCAA_Division_I_schools
  ('Dodge City Community College', 'location', null, 'Dodge City, KS'), -- wikipedia: List_of_NJCAA_Division_I_schools
  ('Harford Community College', 'location', null, 'Bel Air, MD'), -- wikipedia: List_of_NJCAA_Division_I_schools
  ('Navarro College', 'location', null, 'Corsicana, TX'), -- wikipedia: List_of_NJCAA_Division_I_schools
  ('Neosho County', 'location', null, 'Chanute, KS'), -- wikipedia: Neosho_County_Community_College
  ('San Jacinto College', 'location', null, 'Pasadena, TX'), -- wikipedia: List_of_NJCAA_Division_I_schools
  ('Triton College', 'location', null, 'River Grove, IL'), -- wikipedia: List_of_NJCAA_Division_I_schools
  ('USC Lancaster', 'location', null, 'Lancaster, SC'), -- wikipedia: List_of_NJCAA_Division_I_schools
  ('Allegany College of Maryland', 'location', null, 'Cumberland, MD'), -- wikipedia: Allegany_College_of_Maryland
  ('College of Lake County', 'location', null, 'Grayslake, IL'), -- wikipedia: List_of_NJCAA_Division_II_schools
  ('Harper College', 'location', null, 'Palatine, IL'), -- wikipedia: Illinois_N4C_Conference
  ('Heartland Community College', 'location', null, 'Normal, IL'), -- wikipedia: List_of_NJCAA_Division_II_schools
  ('Highland Community College - Illinois', 'location', 'IL', 'Freeport, IL'), -- wikipedia: Highland_Community_College_(Illinois)
  ('Hinds Community College', 'location', null, 'Raymond, MS'), -- wikipedia: Raymond,_Mississippi
  ('Illinois Central College', 'location', null, 'East Peoria, IL'), -- wikipedia: List_of_NJCAA_Division_II_schools
  ('Jones College', 'location', null, 'Ellisville, MS'), -- wikipedia: List_of_colleges_and_universities_in_Mississippi
  ('Lincoln Land Community College', 'location', 'IL', 'Springfield, IL'), -- wikipedia: List_of_NJCAA_Division_II_schools
  ('Macomb Community College', 'location', null, 'Warren, MI'), -- wikipedia: List_of_NJCAA_Division_II_schools
  ('Madison College', 'location', 'WI', 'Madison, WI'), -- wikipedia: Madison_Area_Technical_College
  ('Prairie State College', 'location', null, 'Chicago Heights, IL'), -- wikipedia: List_of_NJCAA_Division_II_schools
  ('Rock Valley College', 'location', null, 'Rockford, IL'), -- wikipedia: Rock_Valley_College
  ('University of Connecticut-Avery Point', 'location', null, 'Groton, CT'), -- https://averypoint.uconn.edu/about/about-uconn-avery-point/
  ('Wallace Community College - Dothan', 'location', null, 'Dothan, AL'), -- wikipedia: Wallace_Community_College
  ('Westchester Community College', 'location', null, 'Valhalla, NY'), -- wikipedia: Westchester_Community_College
  ('Borough of Manhattan Community College', 'location', 'NY', 'New York, NY'), -- wikipedia: List_of_NJCAA_Division_III_schools
  ('Joliet Junior College', 'location', 'IL', 'Joliet, IL'), -- wikipedia: Joliet_Junior_College
  ('Nassau Community College', 'location', null, 'Garden City, NY'), -- wikipedia: List_of_NJCAA_Division_III_schools
  ('Abraham Baldwin Agricultural College', 'location', 'GA', 'Tifton, GA'), -- wikipedia: Southern_States_Athletic_Conference
  ('Andrew College', 'location', 'GA', 'Cuthbert, GA'), -- wikipedia: Southern_States_Athletic_Conference
  ('Bethel University', 'location', 'TN', 'McKenzie, TN'), -- wikipedia: Mid-South_Conference
  ('Blue Mountain Christian', 'location', 'MS', 'Blue Mountain, MS'), -- wikipedia: Southern_States_Athletic_Conference
  ('Brewton-Parker Christian University', 'location', 'GA', 'Mount Vernon, GA'), -- wikipedia: Southern_States_Athletic_Conference
  ('Campbellsville University', 'location', 'KY', 'Campbellsville, KY'), -- wikipedia: Mid-South_Conference
  ('Columbia International University', 'location', 'SC', 'Columbia, SC'), -- wikipedia: List_of_NAIA_institutions
  ('Faulkner University', 'location', 'AL', 'Montgomery, AL'), -- wikipedia: Southern_States_Athletic_Conference
  ('Florida National University', 'location', 'FL', 'Hialeah, FL'), -- wikipedia: List_of_college_athletic_programs_in_Florida
  ('Keiser University', 'location', 'FL', 'West Palm Beach, FL'), -- wikipedia: Sun_Conference
  ('Lindsey Wilson University', 'location', 'KY', 'Columbia, KY'), -- wikipedia: Mid-South_Conference
  ('Louisiana State University Alexandria', 'location', 'LA', 'Alexandria, LA'), -- wikipedia: List_of_NAIA_institutions
  ('Loyola University', 'location', 'LA', 'New Orleans, LA'), -- wikipedia: Southern_States_Athletic_Conference
  ('Midway University', 'location', 'KY', 'Midway, KY'), -- wikipedia: River_States_Conference
  ('New College of Florida', 'location', 'FL', 'Sarasota, FL'), -- wikipedia: Sun_Conference
  ('Saint Thomas University', 'location', 'FL', 'Miami Gardens, FL'), -- wikipedia: Sun_Conference
  ('Talladega College', 'location', 'AL', 'Talladega, AL'), -- wikipedia: Talladega_College
  ('West Virginia University Tech.', 'location', 'WV', 'Beckley, WV'), -- wikipedia: River_States_Conference
  ('William Carey University', 'location', 'MS', 'Hattiesburg, MS'); -- wikipedia: Southern_States_Athletic_Conference
update schools s set conference = fix.now_ from fix where fix.field = 'conference' and s.name = fix.name and s.conference is not distinct from fix.was;
update schools s set division = fix.now_ from fix where fix.field = 'division' and s.name = fix.name and s.division is not distinct from fix.was;
update schools s set location = fix.now_ from fix where fix.field = 'location' and s.name = fix.name and s.location is not distinct from fix.was;
update schools set state = 'AL' where name = 'University of North Alabama' and state is null;
update schools set sports_sponsored = '{Baseball}' where name in ('University of North Alabama', 'Bergen Community College', 'Cayuga Community College') and sports_sponsored = '{}';
update schools set name = 'Neosho County Community College' where name = 'Neosho County';
update schools set name = 'Blue Mountain Christian University' where name = 'Blue Mountain Christian';
update schools set name = 'West Virginia University Institute of Technology' where name = 'West Virginia University Tech.';
update schools set name = 'Loyola University New Orleans' where name = 'Loyola University';

-- 2. Closed. The University of Valley Forge stopped teaching in August
-- 2026 and gave up its accreditation (msche.org). Nothing was filed under
-- it: no target, contact, note or coach. The row was D3, United East
-- Conference, Phoenixville, PA, Baseball, {"athleticScholarship": false}.
delete from schools s where s.name = 'University of Valley Forge'
  and not exists (select 1 from recruiting_targets t where t.school_id = s.id)
  and not exists (select 1 from contacts t where t.school_id = s.id)
  and not exists (select 1 from org_school_notes t where t.school_id = s.id)
  and not exists (select 1 from college_coaches t where t.school_id = s.id);

-- 3. NCAA schools that play baseball and were not on file: name|city, by
-- conference. Division, conference, city and sport only; no cost, GPA or
-- roster figure is claimed for any of them.
insert into schools (name, division, conference, location, state, sports_sponsored, financials, profile_date)
select split_part(r, '|', 1), g.division, g.conference, split_part(r, '|', 2), right(r, 2), '{Baseball}',
       case when g.division = 'D3' then '{"athleticScholarship": false}'::jsonb else '{}'::jsonb end, '2026-12-22'
from (values
  ('D1', 'Southeastern Conference', array[
    'Auburn University|Auburn, AL', 'Louisiana State University|Baton Rouge, LA', 'Mississippi State University|Mississippi State, MS', 'Texas A&M University|College Station, TX', 'University of Arkansas, Fayetteville|Fayetteville, AR', 'University of Georgia|Athens, GA', 'University of Kentucky|Lexington, KY', 'University of Missouri, Columbia|Columbia, MO', 'University of Oklahoma|Norman, OK', 'University of South Carolina, Columbia|Columbia, SC', 'University of Texas at Austin|Austin, TX', 'Vanderbilt University|Nashville, TN'
  ]),
  ('D1', 'Atlantic Coast Conference', array[
    'Clemson University|Clemson, SC', 'Georgia Institute of Technology|Atlanta, GA', 'Stanford University|Stanford, CA', 'University of California, Berkeley|Berkeley, CA', 'University of Miami (Florida)|Coral Gables, FL', 'University of Notre Dame|Notre Dame, IN', 'University of Pittsburgh|Pittsburgh, PA', 'University of Virginia|Charlottesville, VA', 'Virginia Polytechnic Institute and State University|Blacksburg, VA'
  ]),
  ('D1', 'Big 12 Conference', array[
    'Arizona State University|Tempe, AZ', 'Baylor University|Waco, TX', 'Brigham Young University|Provo, UT', 'Kansas State University|Manhattan, KS', 'Oklahoma State University|Stillwater, OK', 'Texas Christian University|Fort Worth, TX', 'Texas Tech University|Lubbock, TX', 'University of Arizona|Tucson, AZ', 'University of Central Florida|Orlando, FL', 'University of Cincinnati|Cincinnati, OH', 'University of Houston|Houston, TX', 'University of Kansas|Lawrence, KS', 'University of Utah|Salt Lake City, UT'
  ]),
  ('D1', 'Big Ten Conference', array[
    'Indiana University, Bloomington|Bloomington, IN', 'Michigan State University|East Lansing, MI', 'Northwestern University|Evanston, IL', 'Pennsylvania State University|University Park, PA', 'Purdue University|West Lafayette, IN', 'Rutgers, The State Univ. of New Jersey, New Brunswick|New Brunswick, NJ', 'The Ohio State University|Columbus, OH', 'University of California, Los Angeles|Los Angeles, CA', 'University of Illinois Urbana-Champaign|Champaign, IL', 'University of Iowa|Iowa City, IA', 'University of Maryland, College Park|College Park, MD', 'University of Michigan|Ann Arbor, MI', 'University of Minnesota, Twin Cities|Minneapolis, MN', 'University of Nebraska, Lincoln|Lincoln, NE', 'University of Oregon|Eugene, OR', 'University of Southern California|Los Angeles, CA', 'University of Washington|Seattle, WA'
  ]),
  ('D1', 'American Conference', array[
    'Rice University|Houston, TX', 'University of Alabama at Birmingham|Birmingham, AL', 'University of North Carolina at Charlotte|Charlotte, NC', 'University of Texas at San Antonio|San Antonio, TX', 'Wichita State University|Wichita, KS'
  ]),
  ('D1', 'Conference USA', array[
    'Kennesaw State University|Kennesaw, GA', 'Middle Tennessee State University|Murfreesboro, TN', 'Missouri State University|Springfield, MO', 'New Mexico State University|Las Cruces, NM', 'Sam Houston State University|Huntsville, TX'
  ]),
  ('D1', 'Sun Belt Conference', array[
    'Georgia State University|Atlanta, GA', 'James Madison University|Harrisonburg, VA', 'Louisiana Tech University|Ruston, LA', 'Old Dominion University|Norfolk, VA', 'University of Louisiana at Lafayette|Lafayette, LA', 'University of Louisiana Monroe|Monroe, LA', 'University of Southern Mississippi|Hattiesburg, MS'
  ]),
  ('D1', 'United Athletic Conference', array[
    'Abilene Christian University|Abilene, TX', 'Tarleton State University|Stephenville, TX', 'University of Arkansas at Little Rock|Little Rock, AR', 'University of Central Arkansas|Conway, AR', 'University of Texas at Arlington|Arlington, TX', 'University of West Georgia|Carrollton, GA'
  ]),
  ('D1', 'Atlantic Sun Conference', array[
    'Bellarmine University|Louisville, KY', 'Queens University of Charlotte|Charlotte, NC'
  ]),
  ('D1', 'Southern Conference', array[
    'Tennessee Technological University|Cookeville, TN', 'University of North Carolina at Greensboro|Greensboro, NC', 'Wofford College|Spartanburg, SC'
  ]),
  ('D1', 'Big South Conference', array[
    'Longwood University|Farmville, VA', 'Presbyterian College|Clinton, SC', 'Radford University|Radford, VA'
  ]),
  ('D1', 'Atlantic 10', array[
    'Saint Louis University|St. Louis, MO', 'St. Bonaventure University|St. Bonaventure, NY', 'University of Dayton|Dayton, OH'
  ]),
  ('D1', 'Big East', array[
    'Butler University|Indianapolis, IN', 'Creighton University|Omaha, NE', 'Xavier University|Cincinnati, OH'
  ]),
  ('D1', 'Ivy League', array[
    'Cornell University|Ithaca, NY'
  ]),
  ('D1', 'Northeast Conference', array[
    'Delaware State University|Dover, DE', 'Le Moyne College|DeWitt, NY', 'University of Maryland Eastern Shore|Princess Anne, MD'
  ]),
  ('D1', 'Metro Conference', array[
    'Iona University|New Rochelle, NY'
  ]),
  ('D1', 'Southwestern Athletic Conf.', array[
    'Alabama A&M University|Huntsville, AL', 'Mississippi Valley State University|Itta Bena, MS', 'Prairie View A&M University|Prairie View, TX', 'Southern University, Baton Rouge|Baton Rouge, LA', 'Texas Southern University|Houston, TX'
  ]),
  ('D1', 'Missouri Valley Conference', array[
    'Bradley University|Peoria, IL', 'Illinois State University|Normal, IL', 'Indiana State University|Terre Haute, IN', 'Southern Illinois University at Carbondale|Carbondale, IL', 'University of Evansville|Evansville, IN', 'University of Illinois Chicago|Chicago, IL', 'Valparaiso University|Valparaiso, IN'
  ]),
  ('D1', 'Ohio Valley Conference', array[
    'Eastern Illinois University|Charleston, IL', 'Lindenwood University|St. Charles, MO', 'Southeast Missouri State University|Cape Girardeau, MO', 'Southern Illinois University Edwardsville|Edwardsville, IL', 'University of Southern Indiana|Evansville, IN', 'University of Tennessee at Martin|Martin, TN', 'Western Illinois University|Macomb, IL'
  ]),
  ('D1', 'Southland Conference', array[
    'Houston Christian University|Houston, TX', 'Lamar University|Beaumont, TX', 'LSU New Orleans|New Orleans, LA', 'Nicholls State University|Thibodaux, LA', 'Northwestern State University|Natchitoches, LA', 'Stephen F. Austin State University|Nacogdoches, TX', 'Texas A&M University-Corpus Christi|Corpus Christi, TX', 'University of Texas Rio Grande Valley|Edinburg, TX', 'University of the Incarnate Word|San Antonio, TX'
  ]),
  ('D1', 'Pac-12 Conference', array[
    'California State University, Fresno|Fresno, CA', 'Dallas Baptist University|Dallas, TX', 'Gonzaga University|Spokane, WA', 'Oregon State University|Corvallis, OR', 'San Diego State University|San Diego, CA', 'Texas State University|San Marcos, TX', 'Washington State University|Pullman, WA'
  ]),
  ('D1', 'Mountain West Conference', array[
    'Grand Canyon University|Phoenix, AZ', 'San Jose State University|San Jose, CA', 'U.S. Air Force Academy|Air Force Academy, CO', 'University of California, Davis|Davis, CA', 'University of Hawaii, Manoa|Honolulu, HI', 'University of Nevada, Las Vegas|Las Vegas, NV', 'University of Nevada, Reno|Reno, NV', 'University of New Mexico|Albuquerque, NM', 'Utah Tech University|St. George, UT'
  ]),
  ('D1', 'West Coast Conference', array[
    'Loyola Marymount University|Los Angeles, CA', 'Pepperdine University|Malibu, CA', 'Saint Mary''s College of California|Moraga, CA', 'Santa Clara University|Santa Clara, CA', 'Seattle University|Seattle, WA', 'University of Portland|Portland, OR', 'University of San Diego|San Diego, CA', 'University of San Francisco|San Francisco, CA', 'University of the Pacific|Stockton, CA'
  ]),
  ('D1', 'Big West Conference', array[
    'California Baptist University|Riverside, CA', 'California Polytechnic State University|San Luis Obispo, CA', 'California State University, Bakersfield|Bakersfield, CA', 'California State University, Fullerton|Fullerton, CA', 'California State University, Northridge|Northridge, CA', 'California State University, Sacramento|Sacramento, CA', 'Long Beach State University|Long Beach, CA', 'University of California, Irvine|Irvine, CA', 'University of California, Riverside|Riverside, CA', 'University of California, San Diego|La Jolla, CA', 'University of California, Santa Barbara|Santa Barbara, CA', 'Utah Valley University|Orem, UT'
  ]),
  ('D1', 'Mid-American Conference', array[
    'Ball State University|Muncie, IN', 'Bowling Green State University|Bowling Green, OH', 'Central Michigan University|Mount Pleasant, MI', 'Eastern Michigan University|Ypsilanti, MI', 'Kent State University|Kent, OH', 'Miami University (Ohio)|Oxford, OH', 'Ohio University|Athens, OH', 'University of Akron|Akron, OH', 'University of Massachusetts, Amherst|Amherst, MA', 'University of Toledo|Toledo, OH', 'Western Michigan University|Kalamazoo, MI'
  ]),
  ('D1', 'Horizon League', array[
    'Northern Illinois University|DeKalb, IL', 'Northern Kentucky University|Highland Heights, KY', 'Oakland University|Rochester, MI', 'University of Wisconsin-Milwaukee|Milwaukee, WI', 'Wright State University|Fairborn, OH', 'Youngstown State University|Youngstown, OH'
  ]),
  ('D1', 'The Summit League', array[
    'North Dakota State University|Fargo, ND', 'Oral Roberts University|Tulsa, OK', 'South Dakota State University|Brookings, SD', 'University of Nebraska Omaha|Omaha, NE', 'University of Northern Colorado|Greeley, CO', 'University of St. Thomas (Minnesota)|St. Paul, MN'
  ]),
  ('D2', 'California Collegiate Athletic Association', array[
    'California State Polytechnic University, Pomona|Pomona, CA', 'California State University, Chico|Chico, CA', 'California State University, Dominguez Hills|Carson, CA', 'California State University, East Bay|Hayward, CA', 'California State University, Los Angeles|Los Angeles, CA', 'California State University, Monterey Bay|Seaside, CA', 'California State University, San Bernardino|San Bernardino, CA', 'California State University, San Marcos|San Marcos, CA', 'California State University, Stanislaus|Turlock, CA', 'Fresno Pacific University|Fresno, CA', 'Menlo College|Atherton, CA'
  ]),
  ('D2', 'Conference Carolinas', array[
    'Ferrum College|Ferrum, VA', 'King University|Bristol, TN', 'University of Mount Olive|Mount Olive, NC', 'Young Harris College|Young Harris, GA'
  ]),
  ('D2', 'Great American Conference', array[
    'East Central University|Ada, OK', 'Henderson State University|Arkadelphia, AR', 'Northwestern Oklahoma State University|Alva, OK', 'Oklahoma Baptist University|Shawnee, OK', 'Ouachita Baptist University|Arkadelphia, AR', 'Southeastern Oklahoma State University|Durant, OK', 'Southern Nazarene University|Bethany, OK', 'Southwestern Oklahoma State University|Weatherford, OK'
  ]),
  ('D2', 'Great Lakes Intercollegiate Athletic Conference', array[
    'Davenport University|Grand Rapids, MI', 'Grand Valley State University|Allendale, MI', 'Purdue University Northwest|Hammond, IN', 'Roosevelt University|Chicago, IL', 'Saginaw Valley State University|University Center, MI', 'University of Wisconsin-Parkside|Somers, WI', 'Wayne State University (Michigan)|Detroit, MI'
  ]),
  ('D2', 'Great Lakes Valley Conference', array[
    'Drury University|Springfield, MO', 'Lewis University|Romeoville, IL', 'Lincoln University (Missouri)|Jefferson City, MO', 'Maryville University of Saint Louis|Town and Country, MO', 'McKendree University|Lebanon, IL', 'Missouri University of Science and Technology|Rolla, MO', 'Quincy University|Quincy, IL', 'Rockhurst University|Kansas City, MO', 'Southwest Baptist University|Bolivar, MO', 'Truman State University|Kirksville, MO', 'University of Illinois Springfield|Springfield, IL', 'University of Indianapolis|Indianapolis, IN', 'University of Missouri-St. Louis|St. Louis, MO', 'Upper Iowa University|Fayette, IA', 'William Jewell College|Liberty, MO'
  ]),
  ('D2', 'Great Midwest Athletic Conference', array[
    'Ashland University|Ashland, OH', 'Cedarville University|Cedarville, OH', 'Hillsdale College|Hillsdale, MI', 'Kentucky Wesleyan College|Owensboro, KY', 'Lake Erie College|Painesville, OH', 'Malone University|Canton, OH', 'Northwood University|Midland, MI', 'Ohio Dominican University|Columbus, OH', 'Tiffin University|Tiffin, OH', 'University of Findlay|Findlay, OH', 'Walsh University|North Canton, OH'
  ]),
  ('D2', 'Great Northwest Athletic Conference', array[
    'Central Washington University|Ellensburg, WA', 'Montana State University Billings|Billings, MT', 'Northwest Nazarene University|Nampa, ID', 'Saint Martin''s University|Lacey, WA', 'Western Oregon University|Monmouth, OR'
  ]),
  ('D2', 'Gulf South Conference', array[
    'Auburn University at Montgomery|Montgomery, AL', 'Delta State University|Cleveland, MS', 'Lee University|Cleveland, TN', 'Trevecca Nazarene University|Nashville, TN', 'Union University (Tennessee)|Jackson, TN', 'Valdosta State University|Valdosta, GA'
  ]),
  ('D2', 'Lone Star Conference', array[
    'Angelo State University|San Angelo, TX', 'Cameron University|Lawton, OK', 'Eastern New Mexico University|Portales, NM', 'Lubbock Christian University|Lubbock, TX', 'Oklahoma Christian University|Oklahoma City, OK', 'St. Edward''s University|Austin, TX', 'St. Mary''s University (Texas)|San Antonio, TX', 'Sul Ross State University|Alpine, TX', 'Texas A&M International University|Laredo, TX', 'Texas A&M University-Kingsville|Kingsville, TX', 'University of Texas at Dallas|Richardson, TX', 'University of Texas at Tyler|Tyler, TX', 'University of Texas Permian Basin|Odessa, TX', 'West Texas A&M University|Canyon, TX'
  ]),
  ('D2', 'Mid-America Intercollegiate Athletics Association', array[
    'Emporia State University|Emporia, KS', 'Fort Hays State University|Hays, KS', 'Missouri Southern State University|Joplin, MO', 'Missouri Western State University|St. Joseph, MO', 'Newman University|Wichita, KS', 'Northeastern State University|Tahlequah, OK', 'Northwest Missouri State University|Maryville, MO', 'Pittsburg State University|Pittsburg, KS', 'Rogers State University|Claremore, OK', 'University of Central Missouri|Warrensburg, MO', 'University of Central Oklahoma|Edmond, OK', 'Washburn University|Topeka, KS'
  ]),
  ('D2', 'Mountain East', array[
    'Davis & Elkins College|Elkins, WV', 'Shawnee State University|Portsmouth, OH', 'University of Charleston (West Virginia)|Charleston, WV', 'West Virginia State University|Institute, WV'
  ]),
  ('D2', 'Northern Sun Intercollegiate Conference', array[
    'Augustana University (South Dakota)|Sioux Falls, SD', 'Bemidji State University|Bemidji, MN', 'Concordia University, St. Paul|St. Paul, MN', 'Minnesota State University, Mankato|Mankato, MN', 'Minot State University|Minot, ND', 'Northern State University|Aberdeen, SD', 'Southwest Minnesota State University|Marshall, MN', 'St. Cloud State University|St. Cloud, MN', 'University of Jamestown|Jamestown, ND', 'University of Mary|Bismarck, ND', 'University of Minnesota Duluth|Duluth, MN', 'University of Minnesota, Crookston|Crookston, MN', 'University of Sioux Falls|Sioux Falls, SD', 'Wayne State College (Nebraska)|Wayne, NE', 'Winona State University|Winona, MN'
  ]),
  ('D2', 'Pacific West Conference', array[
    'Biola University|La Mirada, CA', 'Chaminade University of Honolulu|Honolulu, HI', 'Concordia University Irvine|Irvine, CA', 'Hawaii Pacific University|Honolulu, HI', 'Jessup University|Rocklin, CA', 'Point Loma Nazarene University|San Diego, CA', 'University of Hawaii at Hilo|Hilo, HI', 'Vanguard University|Costa Mesa, CA', 'Westmont College|Santa Barbara, CA'
  ]),
  ('D2', 'Peach Belt Conference', array[
    'Claflin University|Orangeburg, SC', 'Flagler College|St. Augustine, FL', 'Georgia College & State University|Milledgeville, GA', 'Georgia Southwestern State University|Americus, GA', 'Middle Georgia State University|Cochran, GA', 'University of North Georgia|Dahlonega, GA', 'University of South Carolina Aiken|Aiken, SC', 'University of South Carolina Beaufort|Bluffton, SC'
  ]),
  ('D2', 'Pennsylvania State Athletic Conference', array[
    'Pennsylvania Western University, California|California, PA', 'Seton Hill University|Greensburg, PA'
  ]),
  ('D2', 'Rocky Mountain Athletic Conference', array[
    'Adams State University|Alamosa, CO', 'Colorado Christian University|Lakewood, CO', 'Colorado Mesa University|Grand Junction, CO', 'Colorado School of Mines|Golden, CO', 'Colorado State University Pueblo|Pueblo, CO', 'Metropolitan State University of Denver|Denver, CO', 'New Mexico Highlands University|Las Vegas, NM', 'Regis University (Colorado)|Denver, CO', 'University of Colorado, Colorado Springs|Colorado Springs, CO'
  ]),
  ('D2', 'South Atlantic Conference', array[
    'Carson-Newman University|Jefferson City, TN', 'Coker University|Hartsville, SC', 'Emory & Henry University|Emory, VA', 'Mars Hill University|Mars Hill, NC', 'Tusculum University|Tusculum, TN', 'Wingate University|Wingate, NC'
  ]),
  ('D2', 'Sunshine State Conference', array[
    'Barry University|Miami Shores, FL', 'Eckerd College|St. Petersburg, FL', 'Florida Institute of Technology|Melbourne, FL'
  ]),
  ('D2', 'Southern Intercol. Ath. Conf.', array[
    'Albany State University (Georgia)|Albany, GA', 'Clark Atlanta University|Atlanta, GA', 'Kentucky State University|Frankfort, KY', 'Miles College|Fairfield, AL', 'Savannah State University|Savannah, GA'
  ]),
  ('D2', 'Independent', array[
    'Bluefield State University|Bluefield, WV', 'Salem University|Salem, WV'
  ]),
  ('D3', 'Southern California Intercollegiate Athletic Conference', array[
    'Azusa Pacific University|Azusa, CA', 'California Institute of Technology|Pasadena, CA', 'California Lutheran University|Thousand Oaks, CA', 'Chapman University|Orange, CA', 'Claremont McKenna-Harvey Mudd-Scripps Colleges|Claremont, CA', 'Occidental College|Los Angeles, CA', 'Pomona-Pitzer Colleges|Claremont, CA', 'University of La Verne|La Verne, CA', 'University of Redlands|Redlands, CA', 'Whittier College|Whittier, CA'
  ]),
  ('D3', 'Northwest Conference', array[
    'George Fox University|Newberg, OR', 'Lewis & Clark College|Portland, OR', 'Linfield University|McMinnville, OR', 'Pacific Lutheran University|Tacoma, WA', 'Pacific University (Oregon)|Forest Grove, OR', 'University of Puget Sound|Tacoma, WA', 'Whitman College|Walla Walla, WA', 'Whitworth University|Spokane, WA', 'Willamette University|Salem, OR'
  ])
) g(division, conference, rows), unnest(g.rows) r
where not exists (select 1 from schools s where lower(s.name) = lower(split_part(r, '|', 1)));

commit;

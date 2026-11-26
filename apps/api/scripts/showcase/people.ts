/** DEV ONLY: invented customers, areas and addresses for seed-showcase.ts (Lebanon, USD). */

export const AREAS: Array<{ name: string; fee: number; active?: boolean; places: string[] }> = [
  { name: 'Beirut', fee: 3, places: ['Hamra, Makdessi St.', 'Achrafieh, Sassine Sq.', 'Mar Mikhael, Armenia St.', 'Verdun, Rachid Karami St.', 'Badaro, Main St.', 'Gemmayzeh, Gouraud St.', 'Ras Beirut, Bliss St.', 'Mazraa, Corniche El Mazraa'] },
  { name: 'Metn', fee: 4, places: ['Jdeideh, Main Rd.', 'Antelias, Old Rd.', 'Dbayeh, Seaside Rd.', 'Broummana, Main St.', 'Sin El Fil, Hayek Sq.', 'Bikfaya, Church St.'] },
  { name: 'Baabda', fee: 4, places: ['Hazmieh, Mar Takla', 'Hadath, Main Rd.', 'Furn El Chebbak, Old Damascus Rd.', 'Baabda, Palace Rd.'] },
  { name: 'Keserwan', fee: 5, places: ['Jounieh, Fouad Chehab Blvd.', 'Kaslik, Main St.', 'Zouk Mosbeh, Highway Service Rd.', 'Ghazir, Old Souk'] },
  { name: 'Aley', fee: 5, places: ['Aley, Main St.', 'Bhamdoun, Station Rd.', 'Souk El Gharb, Main Rd.'] },
  { name: 'Byblos', fee: 6, places: ['Byblos, Old Souk', 'Amchit, Main Rd.', 'Blat, University St.'] },
  { name: 'Batroun', fee: 6, places: ['Batroun, Old Souk', 'Batroun, Seaside Rd.', 'Chekka, Main Rd.'] },
  { name: 'Saida', fee: 6, places: ['Saida, Riad El Solh St.', 'Saida, Corniche', 'Haret Saida, Main St.'] },
  { name: 'Tripoli', fee: 7, places: ['Tripoli, Azmi St.', 'Tripoli, Mina Corniche', 'Tripoli, Dam w Farez'] },
  { name: 'Zahle', fee: 7, places: ['Zahle, Boulevard', 'Zahle, Haouch El Omara', 'Chtaura, Main Rd.'] },
  { name: 'Tyre', fee: 8, places: ['Tyre, Jal El Bahr', 'Tyre, Old Port Rd.'] },
  { name: 'Baalbek', fee: 9, active: false, places: ['Baalbek, Ras El Ain'] },
];

export const FIRST_F = ['Maya', 'Lea', 'Nour', 'Yasmine', 'Rita', 'Sara', 'Lara', 'Rania', 'Joelle', 'Nadine', 'Christelle', 'Zeina', 'Hiba', 'Tala', 'Lynn', 'Jana', 'Reem', 'Carla', 'Perla', 'Dana', 'Celine', 'Ghina', 'Aya', 'Mira', 'Rawan', 'Stephanie', 'Farah', 'Jessica', 'Nathalie', 'Sandra'];
export const FIRST_M = ['Karim', 'Omar', 'Ali', 'Georges', 'Elie', 'Fadi', 'Hassan', 'Rami', 'Marc', 'Charbel', 'Ziad', 'Jad', 'Samir', 'Tony', 'Wissam', 'Ahmad', 'Anthony', 'Rabih', 'Bilal', 'Ralph', 'Hadi', 'Joe', 'Nabil', 'Mohamad', 'Khalil', 'Walid', 'Tarek', 'Youssef', 'Majd', 'Chadi'];
export const LAST = ['Khoury', 'Haddad', 'Nassar', 'Saab', 'Hajj', 'Fakhoury', 'Karam', 'Daher', 'Hamdan', 'Saleh', 'Mansour', 'Aoun', 'Chamoun', 'Frem', 'Rizk', 'Moussa', 'Itani', 'Sleiman', 'Barakat', 'Abboud', 'Kassab', 'Gemayel', 'Yammine', 'Matar', 'Zein', 'Sabbagh', 'Harb', 'Najjar', 'Tannous', 'Chidiac', 'Ghanem', 'Bitar', 'Daou', 'Srour', 'Rahal', 'Assaf'];

export const BUILDINGS = ['Bldg. Cedar', 'Bldg. Salam', 'Bldg. Rizk', 'Bldg. Al Amal', 'Bldg. Jasmine', 'Bldg. Najjar', 'Bldg. Sea View', 'Bldg. Olive', 'Bldg. Phoenicia', 'Bldg. Al Nour'];
export const NOTES = ['Please call before arriving.', 'Leave with the concierge.', 'Deliver after 5 pm please.', 'Ring the second bell.', 'Gift, please do not include the price.', 'I am at work until 4, call me.', 'Near the pharmacy, 3rd floor.'];

export const CANCEL_REASONS = ['Customer changed their mind', 'Ordered the wrong size, will reorder', 'Could not reach the customer by phone', 'Duplicate order', 'Customer found it cheaper elsewhere'];
export const REFUSE_REASONS = ['Customer refused at the door', 'Not at home, did not answer the phone', 'Said they did not order it', 'Did not have cash ready'];
export const RETURN_REASONS = ['Too small', 'Too big', 'Colour different from the photo', 'Changed their mind', 'Fabric thinner than expected'];
export const COURIERS = ['Toters', 'Wakilni', 'In-house: Fadi'];

import 'package:go_router/go_router.dart';
import 'cards_page.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/cards', builder: (c, s) => const CardsPage()),
  GoRoute(path: '/done', builder: (c, s) => const DonePage()),
]);

import 'pages.dart';
class App extends StatelessWidget {
  Widget build(BuildContext context) => MaterialApp(routes: {
    '/': (c) => const HomePage(),
    '/login': (c) => const LoginPage(),
    '/cart': (c) => const CartPage(),
    '/done': (c) => const DonePage(),
  });
}
